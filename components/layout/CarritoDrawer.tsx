'use client';

import { useEffect, useState } from 'react';
import { motion, AnimatePresence, useAnimation } from 'framer-motion';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { ShoppingBag, X, Trash2, ArrowRight, AlertTriangle, Minus, Plus, Gift, BadgePercent, Sparkles, Package, Check, Ticket } from 'lucide-react';
import { useCarrito } from '@/lib/context/CarritoContext';
import { createClient } from '@/lib/supabase/client';
import { cn, labelTipo, labelCategoriaProducto, formatPrecio } from '@/lib/utils';
import type { Producto, CuponConProducto } from '@/lib/types/database';
import { misCupones } from '@/app/actions/cupones';
import { montoCupon, motivoCuponNoAplica, labelCupon } from '@/lib/utils/cupones';

const GRAMOS = [10, 20, 30, 40];

interface Props {
  upsellTitulo: string;
  upsellTexto:  string;
}

export function CarritoDrawer({ upsellTitulo, upsellTexto }: Props) {
  const { items, totalItems, totalGramos, quitar, actualizar, vaciar, abierto, setAbierto, maxGramos, descuento20, descuento40, costoEnvio, envioGratisDesde, contadorAgregados, agregar, tieneItem, cupon, aplicarCupon, quitarCupon } = useCarrito();
  const router = useRouter();

  // Paso intermedio: 'items' (carrito) o 'sumar' (oferta de destacados)
  const [paso, setPaso] = useState<'items' | 'sumar'>('items');
  const [destacados, setDestacados] = useState<Producto[]>([]);
  // Cupones disponibles del socio (uno por pedido: se ofrece el primero no aplicado)
  const [cuponesDisponibles, setCuponesDisponibles] = useState<CuponConProducto[]>([]);

  // Destacados activos con stock: se cargan al montar (así ya están listos
  // cuando el socio toca "Continuar pedido") y se refrescan al abrir el carrito
  useEffect(() => {
    if (!abierto) setPaso('items');
    createClient()
      .from('productos_publico')
      .select('*')
      .eq('activo', true)
      .eq('destacado', true)
      .gt('stock', 0)
      .order('nombre')
      .then(({ data }) => setDestacados((data as Producto[]) ?? []));
  }, [abierto]);

  useEffect(() => {
    misCupones().then(res => { if (res.ok) setCuponesDisponibles(res.data); });
  }, [abierto]);

  // Los que todavía no están en el pedido
  const paraOfrecer = destacados.filter(p => !tieneItem({ tipo_item: 'producto', id: p.id }));

  function irAConfirmar() {
    setAbierto(false);
    router.push('/socio/pedidos/nuevo');
  }

  // "Continuar pedido": si hay destacados que no están en el carrito, pasa por
  // el paso "Sumá productos"; si no, va directo a confirmar.
  function continuar() {
    if (paraOfrecer.length === 0) { irAConfirmar(); return; }
    setPaso('sumar');
  }

  function agregarDestacado(p: Producto) {
    agregar({
      tipo_item:         'producto',
      id:                p.id,
      nombre:            p.nombre,
      categoria:         p.categoria,
      precio:            p.precio,
      cantidad_unidades: 1,
      stock_disponible:  p.stock,
    });
  }
  const total    = totalGramos; // el límite por pedido aplica solo a las flores
  const excede   = total > maxGramos;
  const porciento = Math.min((total / maxGramos) * 100, 100);

  // Subtotales en $ (items con precio cargado; el envío se calcula al confirmar)
  const subtotalFlores = items.reduce((acc, i) =>
    acc + (i.tipo_item === 'genetica' ? (i.precio_gramo ?? 0) * i.cantidad_gramos : 0), 0);
  const subtotalProd = items.reduce((acc, i) =>
    acc + (i.tipo_item === 'producto' ? (i.precio ?? 0) * i.cantidad_unidades : 0), 0);

  // Descuento por cantidad sobre las flores (gana el umbral mayor)
  const descPct   = totalGramos >= 40 ? descuento40 : totalGramos >= 20 ? descuento20 : 0;
  const descMonto = Math.round(subtotalFlores * descPct) / 100;

  // Envío: misma regla que el checkout, así el total estimado coincide
  const envioGratis = envioGratisDesde > 0 && totalGramos >= envioGratisDesde;
  const montoEnvio  = costoEnvio > 0 && !envioGratis ? costoEnvio : 0;

  // Cupón aplicado: se calcula igual que en la base (después del descuento por cantidad)
  const baseCupon = { subtotalFlores, descMonto, subtotalProd, montoEnvio, totalGramos, items };
  const cuponMotivo = cupon ? motivoCuponNoAplica(cupon, baseCupon) : null;
  const cuponMonto  = cupon ? montoCupon(cupon, baseCupon) : 0;
  const cuponOfrecido = !cupon ? cuponesDisponibles[0] ?? null : null;

  const totalMonto = subtotalFlores - descMonto + subtotalProd + montoEnvio - cuponMonto;

  // Aplicar: si es producto gratis y no está en el carrito, lo agrega
  function aplicar(c: CuponConProducto) {
    if (c.tipo === 'producto_gratis' && c.producto && c.producto_id && !tieneItem({ tipo_item: 'producto', id: c.producto_id })) {
      agregar({
        tipo_item: 'producto', id: c.producto_id, nombre: c.producto.nombre, categoria: c.producto.categoria,
        precio: c.producto.precio, cantidad_unidades: c.cantidad ?? 1, stock_disponible: c.producto.stock,
      });
    }
    aplicarCupon(c);
  }

  // Nudge: empuja al próximo umbral de descuento alcanzable. El ahorro se
  // proyecta sobre el subtotal QUE TENDRÍA al llegar al umbral (los gramos
  // agregados también se bonifican), estimando su precio con el promedio
  // por gramo de las flores ya elegidas — por eso se muestra como "aprox.".
  const gramosConPrecio = items.reduce((acc, i) =>
    acc + (i.tipo_item === 'genetica' && i.precio_gramo != null ? i.cantidad_gramos : 0), 0);
  const precioPromGramo = gramosConPrecio > 0 ? subtotalFlores / gramosConPrecio : 0;

  // ¿El envío pasa a bonificado al llegar al umbral? (y todavía no lo está)
  const envioSeBonifica = (umbral: number) =>
    costoEnvio > 0 && envioGratisDesde > 0 && umbral >= envioGratisDesde && totalGramos < envioGratisDesde;

  const nudge = (() => {
    if (excede || subtotalFlores <= 0) return null;
    if (totalGramos < 20 && descuento20 > 0 && maxGramos >= 20) {
      const faltan = 20 - totalGramos;
      const subtotalProyectado = subtotalFlores + faltan * precioPromGramo;
      const conEnvio = envioSeBonifica(20);
      return {
        faltan,
        pct:      descuento20,
        ahorro:   Math.round(subtotalProyectado * descuento20) / 100 + (conEnvio ? costoEnvio : 0),
        aplicado: 0,
        conEnvio,
      };
    }
    if (totalGramos >= 20 && totalGramos < 40 && descuento40 > descuento20 && maxGramos >= 40) {
      const faltan = 40 - totalGramos;
      const subtotalProyectado = subtotalFlores + faltan * precioPromGramo;
      const conEnvio = envioSeBonifica(40);
      // Extra = bonificación proyectada al 40 menos la ya aplicada, más el envío si se libera
      return {
        faltan,
        pct:      descuento40,
        ahorro:   Math.round(subtotalProyectado * descuento40 - subtotalFlores * descPct) / 100 + (conEnvio ? costoEnvio : 0),
        aplicado: descPct,
        conEnvio,
      };
    }
    return null;
  })();

  /* Animación squeezy del ícono cuando se agrega algo */
  const iconControls = useAnimation();
  useEffect(() => {
    if (contadorAgregados === 0) return;
    iconControls.start({
      scale:    [1, 1.35, 0.75, 1.2, 0.9, 1.05, 1],
      rotate:   [0, -8, 8, -4, 4, 0],
      transition: { duration: 0.55, times: [0, 0.15, 0.35, 0.5, 0.65, 0.82, 1] },
    });
  }, [contadorAgregados, iconControls]);

  return (
    <>
      {/* Botón flotante */}
      <button
        onClick={() => setAbierto(true)}
        className={cn(
          'relative p-2.5 rounded-xl glass-card transition-colors',
          excede
            ? 'text-red-400 border-red-500/40 animate-pulse'
            : totalItems > 0
            ? 'text-club-dorado border-club-dorado/40 shadow-dorado-sm hover:text-club-dorado-claro'
            : 'text-foreground hover:text-club-dorado'
        )}
        aria-label="Ver carrito"
      >
        {/* Latido continuo mientras el pedido tenga items (doble pulso tipo corazón) */}
        <motion.div
          animate={totalItems > 0 && !excede
            ? { scale: [1, 1.18, 1, 1.12, 1] }
            : { scale: 1 }}
          transition={totalItems > 0 && !excede
            ? { duration: 1.1, times: [0, 0.2, 0.45, 0.65, 1], repeat: Infinity, repeatDelay: 1.4, ease: 'easeInOut' }
            : { duration: 0.2 }}
        >
          <motion.div animate={iconControls}>
            <ShoppingBag className="w-5 h-5" />
          </motion.div>
        </motion.div>
        {totalItems > 0 && (
          <motion.span
            key={totalItems}
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            className={cn(
              'absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center',
              excede ? 'bg-red-500 text-white' : 'bg-club-dorado text-club-verde'
            )}
          >
            {totalItems}
          </motion.span>
        )}
      </button>

      <AnimatePresence>
        {abierto && (
          <>
            {/* Overlay */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setAbierto(false)}
              className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm"
            />

            {/* Modal centrado */}
            {/* Entrada squishy: arranca chiquito y ancho, y rebota hasta su tamaño */}
            <motion.div
              initial={{ opacity: 0, scale: 0.7, scaleX: 1.15, y: 28 }}
              animate={{ opacity: 1, scale: 1, scaleX: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 16, transition: { duration: 0.15 } }}
              transition={{ type: 'spring', damping: 15, stiffness: 380, mass: 0.8 }}
              className="fixed z-50 inset-x-4 top-[6vh] sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-md"
            >
              {/* Con muchos productos el panel scrollea adentro y no la página de atrás */}
              <div className="bg-club-verde border border-club-verde-claro/30 rounded-2xl shadow-2xl max-h-[88vh] overflow-y-auto overscroll-contain">
                {/* Header: queda fijo arriba al scrollear */}
                <div className="sticky top-0 z-10 bg-club-verde flex items-center justify-between px-5 py-4 border-b border-club-verde-claro/30">
                  <h2 className="font-avigea text-xl text-foreground flex items-center gap-2">
                    <ShoppingBag className="w-5 h-5 text-club-dorado" />
                    Mi pedido
                  </h2>
                  <button
                    onClick={() => setAbierto(false)}
                    className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {paso === 'sumar' ? (
                  <SumarProductos
                    titulo={upsellTitulo}
                    texto={upsellTexto}
                    productos={destacados}
                    tieneItem={p => tieneItem({ tipo_item: 'producto', id: p.id })}
                    onAgregar={agregarDestacado}
                    onVerCatalogo={() => { setAbierto(false); router.push('/socio/tienda?filtro=otros'); }}
                    onContinuar={irAConfirmar}
                    onVolver={() => setPaso('items')}
                  />
                ) : (
                <>
                {/* Items */}
                <div className="px-5 py-4 space-y-3">
                  {items.length === 0 ? (
                    <div className="text-center py-10 space-y-2">
                      <ShoppingBag className="w-10 h-10 text-muted-foreground/30 mx-auto" />
                      <p className="text-muted-foreground text-sm">Tu pedido está vacío.</p>
                    </div>
                  ) : (
                    items.map(item => (
                      <div key={`${item.tipo_item}:${item.id}`} className="bg-club-verde-claro/20 rounded-xl p-3">
                        <div className="flex items-center justify-between mb-2.5">
                          <div>
                            <p className="text-foreground font-semibold text-sm">{item.nombre}</p>
                            <p className="text-muted-foreground text-xs">
                              {item.tipo_item === 'genetica'
                                ? labelTipo(item.tipo)
                                : labelCategoriaProducto(item.categoria)}
                            </p>
                          </div>
                          <button
                            onClick={() => quitar(item)}
                            className="p-1.5 rounded-lg text-muted-foreground hover:text-red-400 hover:bg-red-500/10 transition-all"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        {item.tipo_item === 'genetica' ? (
                          <>
                            {/* Selector de gramos — ajusta la cantidad de la flor */}
                            <div className="flex gap-1.5">
                              {GRAMOS.map(g => (
                                <button
                                  key={g}
                                  onClick={() => actualizar(item, g)}
                                  className={cn(
                                    'flex-1 py-1.5 rounded-lg text-xs font-bold border transition-all',
                                    item.cantidad_gramos === g
                                      ? 'bg-club-dorado text-club-verde border-club-dorado'
                                      : 'bg-transparent text-muted-foreground border-club-verde-claro/40 hover:border-club-dorado/50 hover:text-foreground'
                                  )}
                                >
                                  {g}g
                                </button>
                              ))}
                            </div>
                            {/* Total acumulado si no coincide con ninguna opción fija */}
                            {!GRAMOS.includes(item.cantidad_gramos) && (
                              <p className="text-xs text-club-dorado mt-1.5 text-center font-semibold">
                                {item.cantidad_gramos}g en pedido
                              </p>
                            )}
                            {item.precio_gramo != null && (
                              <p className="text-right text-club-dorado font-bold text-sm mt-2">
                                {formatPrecio(item.precio_gramo * item.cantidad_gramos)}
                              </p>
                            )}
                          </>
                        ) : (
                          /* Stepper de unidades para productos */
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => actualizar(item, item.cantidad_unidades - 1)}
                                disabled={item.cantidad_unidades <= 1}
                                className="p-1.5 rounded-lg border border-club-verde-claro/40 text-foreground hover:border-club-dorado/50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <span className="w-10 text-center text-sm font-bold text-foreground">{item.cantidad_unidades}</span>
                              <button
                                onClick={() => actualizar(item, item.cantidad_unidades + 1)}
                                disabled={item.cantidad_unidades >= item.stock_disponible}
                                className="p-1.5 rounded-lg border border-club-verde-claro/40 text-foreground hover:border-club-dorado/50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            {item.precio != null && (
                              <span className="text-club-dorado font-bold text-sm">
                                {formatPrecio(item.precio * item.cantidad_unidades)}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>

                {/* Footer */}
                {items.length > 0 && (
                  <div className="px-5 py-4 border-t border-club-verde-claro/30 space-y-3">
                    {/* Cupón personal: ofrecido (Aplicar) o ya aplicado (Quitar) */}
                    {(cuponOfrecido || cupon) && (
                      <motion.div
                        initial={{ opacity: 0, scale: 0.85, scaleX: 1.1 }}
                        animate={{ opacity: 1, scale: 1, scaleX: 1 }}
                        transition={{ type: 'spring', stiffness: 400, damping: 14 }}
                        className="rounded-xl bg-club-dorado/10 border border-club-dorado/40 px-3 py-2.5 space-y-1.5"
                      >
                        <div className="flex items-start gap-2.5">
                          <Ticket className="w-4 h-4 text-club-dorado shrink-0 mt-0.5" />
                          <div className="min-w-0 flex-1">
                            <p className="text-club-dorado font-bold text-sm">{labelCupon((cupon ?? cuponOfrecido)!)}</p>
                            <p className="text-foreground/80 text-xs leading-relaxed whitespace-pre-wrap">{(cupon ?? cuponOfrecido)!.mensaje}</p>
                          </div>
                        </div>
                        {cupon ? (
                          <div className="flex items-center justify-between gap-2">
                            <p className={cn('text-xs', cuponMotivo ? 'text-amber-300' : 'text-emerald-400 font-semibold')}>
                              {cuponMotivo ?? `Aplicado: −${formatPrecio(cuponMonto)}`}
                            </p>
                            <button onClick={quitarCupon} className="text-xs text-muted-foreground hover:text-red-400 transition-colors shrink-0">
                              Quitar
                            </button>
                          </div>
                        ) : (
                          <motion.button
                            whileTap={{ scale: 0.94 }}
                            onClick={() => aplicar(cuponOfrecido!)}
                            className="w-full py-2 rounded-lg bg-club-dorado text-club-verde text-xs font-bold flex items-center justify-center gap-1.5 shadow-dorado-sm"
                          >
                            <Gift className="w-3.5 h-3.5" /> Aplicar cupón
                          </motion.button>
                        )}
                      </motion.div>
                    )}

                    {/* Nudge hacia el próximo descuento por cantidad */}
                    {nudge && (
                      <div className="flex items-start gap-2.5 px-3 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-xs leading-relaxed">
                        {nudge.aplicado > 0
                          ? <BadgePercent className="w-4 h-4 shrink-0 mt-0.5" />
                          : <Gift className="w-4 h-4 shrink-0 mt-0.5" />}
                        <p>
                          {nudge.aplicado > 0 ? (
                            <>
                              ¡Ya tenés <span className="font-bold">{nudge.aplicado}% off</span> aplicado!
                              Con <span className="font-bold">{nudge.faltan}g más</span> de flores pasás
                              al {nudge.pct}%{nudge.conEnvio && <> y el <span className="font-bold">envío va bonificado</span></>} —
                              ahorrarías <span className="font-bold">{formatPrecio(nudge.ahorro)}</span> extra.
                            </>
                          ) : (
                            <>
                              Sumá <span className="font-bold">{nudge.faltan}g más</span> de flores y
                              llevate <span className="font-bold">{nudge.pct}% off</span>
                              {nudge.conEnvio && <> con el <span className="font-bold">envío bonificado</span></>} —
                              ahorrarías <span className="font-bold">{formatPrecio(nudge.ahorro)}</span>.
                            </>
                          )}
                        </p>
                      </div>
                    )}

                    {/* Total estimado con descuento por cantidad */}
                    {totalMonto > 0 && (
                      <div className="space-y-1">
                        {(descMonto > 0 || costoEnvio > 0) && (
                          <div className="flex justify-between items-center text-xs text-muted-foreground">
                            <span>Subtotal</span>
                            <span>{formatPrecio(subtotalFlores + subtotalProd)}</span>
                          </div>
                        )}
                        {/* El envío entra a precio pleno; si está bonificado se resta abajo */}
                        {costoEnvio > 0 && (
                          <div className="flex justify-between items-center text-xs text-muted-foreground">
                            <span>Envío</span>
                            <span>{formatPrecio(costoEnvio)}</span>
                          </div>
                        )}
                        {descMonto > 0 && (
                          <div className="flex justify-between items-center text-xs">
                            <span className="text-emerald-400 font-semibold">
                              Bonificación {descPct}% ({totalGramos >= 40 ? '40g' : '20g'} o más)
                            </span>
                            <span className="text-emerald-400 font-semibold">−{formatPrecio(descMonto)}</span>
                          </div>
                        )}
                        {envioGratis && costoEnvio > 0 && (
                          <div className="flex justify-between items-center text-xs">
                            <span className="text-emerald-400 font-semibold">Bonificación envío</span>
                            <span className="text-emerald-400 font-semibold">−{formatPrecio(costoEnvio)}</span>
                          </div>
                        )}
                        {cuponMonto > 0 && (
                          <div className="flex justify-between items-center text-xs">
                            <span className="text-club-dorado font-semibold">Cupón</span>
                            <span className="text-club-dorado font-semibold">−{formatPrecio(cuponMonto)}</span>
                          </div>
                        )}
                        <div className="flex justify-between items-center text-sm">
                          <span className="text-muted-foreground">Total estimado</span>
                          <span className="text-club-dorado font-bold text-base">{formatPrecio(totalMonto)}</span>
                        </div>
                      </div>
                    )}

                    {/* Barra de límite */}
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs text-muted-foreground">
                        <span>Flores en el pedido</span>
                        <span className={cn('font-bold', excede ? 'text-red-400' : 'text-foreground')}>
                          {total}g / {maxGramos}g
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-club-verde-claro/30 overflow-hidden">
                        <motion.div
                          className={cn(
                            'h-full rounded-full',
                            excede ? 'bg-red-400' : 'bg-club-dorado'
                          )}
                          animate={{ width: `${porciento}%` }}
                          transition={{ type: 'spring', damping: 20, stiffness: 200 }}
                        />
                      </div>
                    </div>

                    {excede ? (
                      <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-red-500/15 border border-red-500/30 text-red-400 text-xs">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        El máximo por pedido es {maxGramos}g. Reducí alguna cantidad.
                      </div>
                    ) : (
                      <motion.button
                        whileTap={{ scale: 0.95 }}
                        whileHover={{ scale: 1.02 }}
                        onClick={continuar}
                        className="btn-primary w-full py-3 text-sm flex items-center justify-center gap-2"
                      >
                        Continuar pedido <ArrowRight className="w-4 h-4" />
                      </motion.button>
                    )}

                    <button
                      onClick={vaciar}
                      className="w-full text-center text-xs text-muted-foreground hover:text-red-400 transition-colors py-1"
                    >
                      Vaciar pedido
                    </button>
                  </div>
                )}
                </>
                )}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
}

// ============================================================
// Paso "Sumá productos": oferta de destacados antes de confirmar
// ============================================================

interface SumarProps {
  titulo:        string;
  texto:         string;
  productos:     Producto[];
  tieneItem:     (p: Producto) => boolean;
  onAgregar:     (p: Producto) => void;
  onVerCatalogo: () => void;
  onContinuar:   () => void;
  onVolver:      () => void;
}

function SumarProductos({ titulo, texto, productos, tieneItem, onAgregar, onVerCatalogo, onContinuar, onVolver }: SumarProps) {
  return (
    <>
      <div className="px-5 py-4 space-y-3">
        <div className="flex items-start gap-2">
          <Sparkles className="w-5 h-5 text-club-dorado shrink-0 mt-0.5" />
          <div>
            <p className="text-foreground font-semibold">{titulo}</p>
            {texto && <p className="text-muted-foreground text-xs mt-0.5">{texto}</p>}
          </div>
        </div>

        <div className="space-y-2">
          {productos.map(p => {
            const agregado = tieneItem(p);
            return (
              <div key={p.id} className="flex items-center gap-3 bg-club-verde-claro/20 rounded-xl p-2.5">
                <div className="relative w-12 h-12 rounded-lg overflow-hidden bg-club-verde-claro/20 shrink-0">
                  {p.imagen_url
                    ? <Image src={p.imagen_url} alt={p.nombre} fill className="object-cover" />
                    : <Package className="w-6 h-6 text-muted-foreground/30 absolute inset-0 m-auto" />}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-foreground text-sm font-semibold truncate">{p.nombre}</p>
                  <p className="text-muted-foreground text-xs">
                    {labelCategoriaProducto(p.categoria)}
                    {p.precio != null && <> · <span className="text-club-dorado font-semibold">{formatPrecio(p.precio)}</span></>}
                  </p>
                </div>
                <button
                  onClick={() => !agregado && onAgregar(p)}
                  disabled={agregado}
                  className={cn(
                    'shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-all',
                    agregado
                      ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                      : 'bg-club-dorado/15 border-club-dorado/40 text-club-dorado hover:bg-club-dorado/25'
                  )}
                >
                  {agregado ? <><Check className="w-3.5 h-3.5" /> Agregado</> : <><Plus className="w-3.5 h-3.5" /> Agregar</>}
                </button>
              </div>
            );
          })}
        </div>

        <button onClick={onVerCatalogo} className="w-full text-center text-xs text-club-dorado hover:text-club-dorado/80 transition-colors py-1">
          Ver todos los productos
        </button>
      </div>

      <div className="px-5 py-4 border-t border-club-verde-claro/30 space-y-2">
        <button onClick={onContinuar} className="btn-primary w-full py-3 text-sm flex items-center justify-center gap-2">
          Continuar con el pedido <ArrowRight className="w-4 h-4" />
        </button>
        <button onClick={onVolver} className="w-full text-center text-xs text-muted-foreground hover:text-foreground transition-colors py-1">
          Volver al pedido
        </button>
      </div>
    </>
  );
}
