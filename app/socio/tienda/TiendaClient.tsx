'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import Image from 'next/image';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Leaf, Package, Search, ShoppingBag, AlertTriangle, Plus, Minus, CheckCircle2, Star, Lock } from 'lucide-react';
import { useCarrito } from '@/lib/context/CarritoContext';
import { cn, labelTipo, labelCategoriaProducto, labelCalidad, labelCultivo, formatPrecio } from '@/lib/utils';
import type { StockPublico, Producto } from '@/lib/types/database';
import type { pasosSocio } from '@/lib/utils';

const stagger = { hidden: {}, visible: { transition: { staggerChildren: 0.06 } } };
const fadeUp  = { hidden: { opacity: 0, y: 20 }, visible: { opacity: 1, y: 0, transition: { duration: 0.4 } } };

// Paleta de etiquetas: dos acentos máximo. Calidad en dorado (Premium
// fuerte, Regular neutro visible) y cultivo en esmeralda suave.
const chipNeutro   = 'px-3 py-1 rounded-full font-semibold border border-white/25 bg-white/10 text-foreground/90';
const chipPremium  = 'px-3 py-1 rounded-full font-bold border border-club-dorado/60 bg-club-dorado/15 text-club-dorado shadow-dorado-sm';
const chipCultivo  = 'px-3 py-1 rounded-full font-semibold border border-emerald-400/35 bg-emerald-500/10 text-emerald-300';

// Línea de predominancia estilo carta: "Predominancia sativa" / "Híbrida"
function labelPredominancia(tipo: string): string {
  return tipo === 'hibrida' ? 'Híbrida' : `Predominancia ${labelTipo(tipo).toLowerCase()}`;
}

// Barra visual de cannabinoide (THC/CBD) con punto deslizado, estilo carta
function BarraCannabinoide({ label, valor, max }: { label: string; valor: number; max: number }) {
  const pct = Math.min(Math.max((valor / max) * 100, 0), 100);
  return (
    <div>
      <div className="flex justify-between items-baseline mb-1.5">
        <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">{label}</span>
        <span className="text-xs font-bold text-foreground/80">{valor}%</span>
      </div>
      <div className="relative h-2.5 rounded-full bg-white/10">
        <div
          className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-club-dorado/30 to-club-dorado"
          style={{ width: `${pct}%` }}
        />
        <span
          className="absolute top-1/2 -translate-y-1/2 -ml-2 w-4 h-4 rounded-full bg-white shadow-md ring-2 ring-black/20"
          style={{ left: `${pct}%` }}
        />
      </div>
    </div>
  );
}

// Filtro unificado: flores secas + aceites + otros productos
type Filtro = 'todos' | 'flores' | 'aceite' | 'otros';
const FILTROS: Filtro[] = ['todos', 'flores', 'aceite', 'otros'];

// Entrada renderizable: una flor (genética) o un producto
type Entry = { kind: 'flor'; data: StockPublico } | { kind: 'producto'; data: Producto };

interface Props {
  flores:            StockPublico[];
  productos:         Producto[];
  puedeHacerPedidos: boolean;
  // Si falta aceptar los T&C, el aviso de bloqueo apunta a eso en vez de a la documentación
  pasos: ReturnType<typeof pasosSocio>;   // qué le falta al socio para pedir
}

export function TiendaClient({ flores, productos, puedeHacerPedidos, pasos }: Props) {
  // El chip inicial puede venir por URL (el carrito enlaza a ?filtro=otros)
  const filtroUrl = useSearchParams().get('filtro') as Filtro | null;
  const [filtro, setFiltro]     = useState<Filtro>(filtroUrl && FILTROS.includes(filtroUrl) ? filtroUrl : 'todos');
  const [busqueda, setBusqueda] = useState('');

  // Lista combinada: flores primero, productos después (destacados primero)
  const productosOrdenados = [...productos].sort((a, b) => Number(b.destacado) - Number(a.destacado));
  const entradas: Entry[] = [
    ...flores.map(f => ({ kind: 'flor' as const, data: f })),
    ...productosOrdenados.map(p => ({ kind: 'producto' as const, data: p })),
  ];

  const q = busqueda.trim().toLowerCase();
  const filtradas = entradas.filter(e => {
    // Filtro por tipo
    if (filtro === 'flores' && e.kind !== 'flor') return false;
    if (filtro === 'aceite' && !(e.kind === 'producto' && e.data.categoria === 'aceite')) return false;
    if (filtro === 'otros'  && !(e.kind === 'producto' && e.data.categoria !== 'aceite')) return false;
    // Filtro por búsqueda
    return e.data.nombre.toLowerCase().includes(q);
  });

  // Mostrar solo los filtros que tienen contenido
  const hayFlores  = flores.length > 0;
  const hayAceite  = productos.some(p => p.categoria === 'aceite');
  const hayOtros   = productos.some(p => p.categoria !== 'aceite');
  const filtros: { label: string; value: Filtro }[] = [
    { label: 'Todos', value: 'todos' },
    ...(hayFlores ? [{ label: 'Flores secas', value: 'flores' as const }] : []),
    ...(hayAceite ? [{ label: 'Aceites',      value: 'aceite' as const }] : []),
    ...(hayOtros  ? [{ label: 'Otros',        value: 'otros'  as const }] : []),
  ];

  return (
    <div className="space-y-6">

      <div>
        <h1 className="font-avigea text-3xl text-foreground flex items-center gap-3">
          <ShoppingBag className="w-7 h-7 text-club-dorado" />
          Catálogo
        </h1>
        <div className="divider-dorado mt-2" />
      </div>

      {/* Bloqueado hasta completar perfil y términos; habilitado, se pide el REPROCANN */}
      {!puedeHacerPedidos ? (
        <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}
          className="px-5 py-4 rounded-xl bg-red-500/10 border border-red-500/30 space-y-2.5">
          <p className="text-red-200 text-sm font-semibold flex items-center gap-2">
            <Lock className="w-4 h-4" /> Todavía no podés hacer pedidos. Podés mirar el catálogo mientras tanto.
          </p>
          <div className="flex flex-wrap gap-2">
            {!pasos.perfil && (
              <Link href="/socio/perfil" className="px-3 py-1.5 rounded-lg bg-club-dorado text-club-verde text-xs font-bold">
                Completar perfil{!pasos.direccion ? ' (dirección validada)' : ''} →
              </Link>
            )}
            {!pasos.terminos && (
              <Link href="/socio/perfil#terminos" className="px-3 py-1.5 rounded-lg bg-club-dorado text-club-verde text-xs font-bold">
                Aceptar términos →
              </Link>
            )}
            {pasos.habilitado && (
              <span className="text-red-200/80 text-xs">Tu cuenta está pendiente de habilitación. Contactá al club.</span>
            )}
          </div>
        </motion.div>
      ) : !pasos.validada ? (
        <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}
          className="flex items-start gap-3 px-5 py-4 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-300">
          <AlertTriangle className="w-5 h-5 flex-shrink-0 mt-0.5" />
          <p className="text-sm">
            Validá tu dirección en tu perfil: buscala y elegila de la lista. Podés sumar piso e indicaciones para la entrega.{' '}
            <Link href="/socio/perfil" className="text-club-dorado underline underline-offset-2">Validar dirección →</Link>
          </p>
        </motion.div>
      ) : !pasos.reprocann && (
        <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}
          className="flex items-start gap-3 px-5 py-4 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-300">
          <AlertTriangle className="w-5 h-5 flex-shrink-0 mt-0.5" />
          <p className="text-sm">
            Cargá tu trámite de REPROCANN en tu perfil.{' '}
            <Link href="/socio/perfil#certificado" className="text-club-dorado underline underline-offset-2">Cargar REPROCANN →</Link>
          </p>
        </motion.div>
      )}

      {/* Buscador + filtros */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input
            type="text"
            placeholder="Buscar en el catálogo..."
            value={busqueda}
            onChange={e => setBusqueda(e.target.value)}
            className="input-club w-full pl-10"
          />
        </div>
        {filtros.length > 1 && (
          <div className="flex gap-1.5 p-1 glass-card rounded-xl overflow-x-auto">
            {filtros.map(f => (
              <button
                key={f.value}
                onClick={() => setFiltro(f.value)}
                className={cn(
                  'px-4 py-2 rounded-lg text-sm font-medium transition-all duration-200 whitespace-nowrap',
                  filtro === f.value
                    ? 'bg-club-dorado text-club-verde shadow-dorado-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Grid combinado */}
      {filtradas.length === 0 ? (
        <div className="glass-card p-16 text-center">
          <Package className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="text-muted-foreground">
            {entradas.length === 0
              ? 'Próximamente habrá productos disponibles.'
              : 'No hay nada con ese filtro.'}
          </p>
        </div>
      ) : (
        <motion.div
          variants={stagger}
          initial="hidden"
          animate="visible"
          className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6"
        >
          {filtradas.map(e =>
            e.kind === 'flor'
              ? <FlorCard key={`flor:${e.data.genetica_id}`} flor={e.data} puedeHacerPedidos={puedeHacerPedidos} />
              : <ProductoCard key={`prod:${e.data.id}`} producto={e.data} puedeHacerPedidos={puedeHacerPedidos} />
          )}
        </motion.div>
      )}
    </div>
  );
}

// ============================================================
// Card de flor (genética) — se agrega directo desde la tienda,
// igual que los productos; el detalle queda en la imagen/nombre
// ============================================================
const GRAMOS_FLOR = [10, 20, 30, 40];

function FlorCard({ flor, puedeHacerPedidos }: { flor: StockPublico; puedeHacerPedidos: boolean }) {
  const { agregar, tieneItem, descuento20, descuento40 } = useCarrito();
  const enCarrito = tieneItem({ tipo_item: 'genetica', id: flor.genetica_id });
  const sinStock  = flor.stock_total_gramos < Math.min(...GRAMOS_FLOR);
  // Descripción larga: se recorta a 4 líneas con "Ver más"
  const [verMas, setVerMas] = useState(false);
  const larga = (flor.descripcion?.length ?? 0) > 220;

  const [cantidad, setCantidad] = useState(10);
  const [feedback, setFeedback] = useState(false);

  const handleAgregar = () => {
    agregar({
      tipo_item:        'genetica',
      id:               flor.genetica_id,
      nombre:           flor.nombre,
      tipo:             flor.tipo,
      cantidad_gramos:  cantidad,
      stock_disponible: flor.stock_total_gramos,
      precio_gramo:     flor.precio_gramo,
    });
    setFeedback(true);
    setTimeout(() => setFeedback(false), 1400);
  };

  return (
    <motion.div
      variants={fadeUp}
      className={cn(
        // Fondo verde profundo (familia del degradado del fondo): hace
        // saltar el contenido. Sin altura propia: la grilla estira parejo.
        'glass-card !bg-[#04231f]/95 overflow-hidden group transition-all duration-300 hover:border-club-dorado/30 hover:-translate-y-1 hover:shadow-dorado-sm border border-white/5 flex flex-col',
        sinStock && 'opacity-70'
      )}
    >
      <div className="relative h-64 sm:h-72 bg-club-verde-claro/20 overflow-hidden shrink-0">
        {flor.imagen_url ? (
          <Image src={flor.imagen_url} alt={flor.nombre} fill className="object-cover group-hover:scale-110 transition-transform duration-700 ease-out" />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-muted-foreground/20">
            <Leaf className="w-20 h-20" />
          </div>
        )}
        {/* Degradado inferior: da profundidad a la foto */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-black/20 opacity-70 group-hover:opacity-40 transition-opacity duration-500 pointer-events-none" />

        {/* Cinta diagonal NOVEDAD */}
        {flor.novedad && (
          <div className="absolute top-0 right-0 w-44 h-44 overflow-hidden pointer-events-none" aria-hidden>
            <span className="absolute top-[34px] right-[-46px] rotate-45 bg-gradient-to-r from-club-dorado-oscuro via-club-dorado to-club-dorado-claro text-club-verde text-sm font-bold uppercase tracking-[0.3em] px-14 py-2 border-y-2 border-white/30 shadow-dorado-md">
              Novedad
            </span>
          </div>
        )}

        {enCarrito && (
          <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full text-xs font-bold backdrop-blur-sm border bg-club-dorado/90 text-club-verde border-club-dorado/40 flex items-center gap-1">
            <ShoppingBag className="w-3 h-3" /> En pedido
          </span>
        )}
      </div>

      {/* gap (no space-y): space-y pisa el mt-auto del bloque de agregar */}
      <div className="p-4 flex flex-col flex-1 gap-2.5">
        <div>
          <h3 className="font-avigea text-2xl text-foreground leading-tight">
            {flor.nombre}
            {flor.banco && <span className="text-muted-foreground text-sm font-sans font-normal"> by {flor.banco}</span>}
          </h3>
          {/* Línea de predominancia estilo carta */}
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-club-dorado mt-1.5">
            {labelPredominancia(flor.tipo)}
          </p>
        </div>

        {/* Barras de cannabinoides estilo carta */}
        {(flor.thc != null || flor.cbd != null) && (
          <div className="grid grid-cols-2 gap-5 pt-1.5 pb-0.5">
            {flor.thc != null && <BarraCannabinoide label="THC" valor={flor.thc} max={30} />}
            {flor.cbd != null && <BarraCannabinoide label="CBD" valor={flor.cbd} max={15} />}
          </div>
        )}

        {/* Precio */}
        {flor.precio_gramo != null && (
          <p className="text-club-dorado font-bold text-sm">
            {formatPrecio(flor.precio_gramo)} <span className="text-xs font-normal text-muted-foreground">por gramo</span>
          </p>
        )}

        {/* Etiquetas unificadas (solo Premium lleva acento) */}
        {(flor.calidad || flor.cultivo) && (
          <div className="flex items-center flex-wrap gap-1.5 text-xs">
            {flor.calidad && (
              <span className={flor.calidad === 'premium' ? chipPremium : chipNeutro}>
                {labelCalidad(flor.calidad)}
              </span>
            )}
            {flor.cultivo && (
              <span className={chipCultivo}>{labelCultivo(flor.cultivo)}</span>
            )}
          </div>
        )}

        {/* Descripción: corta para que se vea el botón de agregar; la larga se despliega */}
        {flor.descripcion && (
          <div>
            <p className={cn('text-muted-foreground text-xs leading-relaxed', larga && !verMas && 'line-clamp-4')}>{flor.descripcion}</p>
            {larga && (
              <button type="button" onClick={() => setVerMas(v => !v)} className="mt-1 text-club-dorado text-xs font-semibold hover:text-club-dorado/80">
                {verMas ? 'Ver menos' : 'Ver más'}
              </button>
            )}
          </div>
        )}

        {/* Selector de gramos + agregar (igual que productos) */}
        <div className="mt-auto pt-2 space-y-2">
          {sinStock ? (
            <button disabled className="w-full py-2.5 rounded-xl text-sm font-semibold bg-club-verde-claro/10 text-muted-foreground cursor-not-allowed border border-club-verde-claro/20">
              Sin stock
            </button>
          ) : !puedeHacerPedidos ? (
            <button disabled className="w-full py-2.5 rounded-xl text-sm font-semibold bg-club-verde-claro/10 text-muted-foreground cursor-not-allowed border border-club-verde-claro/20">
              Pedidos no habilitados
            </button>
          ) : (
            <>
              <div className="flex gap-1.5">
                {GRAMOS_FLOR.map(g => (
                  <button
                    key={g}
                    onClick={() => setCantidad(g)}
                    disabled={g > flor.stock_total_gramos}
                    className={cn(
                      'flex-1 py-1.5 rounded-lg text-xs font-bold border transition-all disabled:opacity-30 disabled:cursor-not-allowed',
                      cantidad === g
                        ? 'bg-club-dorado text-club-verde border-club-dorado'
                        : 'bg-transparent text-muted-foreground border-club-verde-claro/40 hover:border-club-dorado/50 hover:text-foreground'
                    )}
                  >
                    {g}g
                  </button>
                ))}
              </div>

              <motion.button
                onClick={handleAgregar}
                whileTap={{ scale: 0.97 }}
                className={cn(
                  'w-full py-2.5 rounded-xl text-sm font-semibold flex items-center justify-center gap-1.5 transition-all duration-200',
                  feedback
                    ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                    : 'bg-club-dorado/15 text-club-dorado border border-club-dorado/30 hover:bg-club-dorado/25'
                )}
              >
                {feedback
                  ? <><CheckCircle2 className="w-4 h-4" /> Agregado</>
                  : <>
                      <Plus className="w-4 h-4" /> Agregar {cantidad}g
                      {flor.precio_gramo != null && (
                        <span className="font-bold">· {formatPrecio(cantidad * flor.precio_gramo)}</span>
                      )}
                    </>
                }
              </motion.button>

              {/* Descuentos por cantidad (sobre el total de flores del pedido) */}
              {(descuento20 > 0 || descuento40 > 0) && (
                <p className="text-[11px] text-emerald-400/90 text-center leading-snug">
                  🎁 {descuento20 > 0 && <>20g o más: <span className="font-bold">{descuento20}% off</span></>}
                  {descuento20 > 0 && descuento40 > 0 && ' · '}
                  {descuento40 > 0 && <>40g o más: <span className="font-bold">{descuento40}% off</span></>}
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </motion.div>
  );
}

// ============================================================
// Card de producto — selector de unidades + agregar al carrito
// ============================================================
function ProductoCard({ producto, puedeHacerPedidos }: { producto: Producto; puedeHacerPedidos: boolean }) {
  const { agregar, tieneItem } = useCarrito();
  const enCarrito = tieneItem({ tipo_item: 'producto', id: producto.id });
  const sinStock  = producto.stock === 0;

  const [cantidad, setCantidad] = useState(1);
  const [feedback, setFeedback] = useState(false);

  const handleAgregar = () => {
    agregar({
      tipo_item:         'producto',
      id:                producto.id,
      nombre:            producto.nombre,
      categoria:         producto.categoria,
      precio:            producto.precio,
      cantidad_unidades: cantidad,
      stock_disponible:  producto.stock,
    });
    setFeedback(true);
    setTimeout(() => setFeedback(false), 1400);
  };

  return (
    <motion.div
      variants={fadeUp}
      className={cn(
        'glass-card !bg-[#04231f]/95 overflow-hidden group transition-all duration-300 hover:border-club-dorado/30 hover:-translate-y-1 hover:shadow-dorado-sm border border-white/5 flex flex-col',
        sinStock && 'opacity-70'
      )}
    >
      <Link href={`/socio/producto/${producto.id}`} className="block relative h-64 sm:h-72 bg-club-verde-claro/20 overflow-hidden shrink-0">
        {producto.imagen_url ? (
          <Image src={producto.imagen_url} alt={producto.nombre} fill className="object-cover group-hover:scale-110 transition-transform duration-700 ease-out" />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-muted-foreground/20">
            <Package className="w-20 h-20" />
          </div>
        )}
        {/* Degradado inferior: da profundidad y legibilidad a los badges */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-black/20 opacity-70 group-hover:opacity-40 transition-opacity duration-500 pointer-events-none" />
        <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full text-xs font-medium border border-white/20 bg-black/40 text-white/90 backdrop-blur-sm flex items-center gap-1">
          {producto.destacado && <Star className="w-3 h-3 text-club-dorado fill-current" />}
          {labelCategoriaProducto(producto.categoria)}
        </span>
        {sinStock && (
          <span className="absolute top-3 right-3 px-2.5 py-1 rounded-full text-xs font-bold bg-gray-900/80 text-gray-400 border border-gray-500/40 backdrop-blur-sm">
            Sin stock
          </span>
        )}
        {!sinStock && enCarrito && (
          <span className="absolute top-3 right-3 px-2.5 py-1 rounded-full text-xs font-bold backdrop-blur-sm border bg-club-dorado/90 text-club-verde border-club-dorado/40 flex items-center gap-1">
            <ShoppingBag className="w-3 h-3" /> En pedido
          </span>
        )}
      </Link>

      <div className="p-4 flex flex-col flex-1 gap-2">
        <Link href={`/socio/producto/${producto.id}`} className="block">
          <h3 className="font-avigea text-lg text-foreground leading-tight hover:text-club-dorado transition-colors">{producto.nombre}</h3>
        </Link>
        {producto.descripcion && (
          <p className="text-muted-foreground text-xs line-clamp-2">{producto.descripcion}</p>
        )}

        <div className="flex items-center justify-between pt-1">
          {producto.precio != null
            ? <span className="text-club-dorado font-bold">${producto.precio.toFixed(2)}</span>
            : <span className="text-muted-foreground text-sm">Consultar precio</span>
          }
          {!sinStock && <span className="text-muted-foreground text-xs">{producto.stock} disponibles</span>}
        </div>

        {/* Acción: selector de unidades + agregar */}
        <div className="mt-auto pt-2">
          {sinStock ? (
            <button disabled className="w-full py-2.5 rounded-xl text-sm font-semibold bg-club-verde-claro/10 text-muted-foreground cursor-not-allowed border border-club-verde-claro/20">
              Sin stock
            </button>
          ) : !puedeHacerPedidos ? (
            <button disabled className="w-full py-2.5 rounded-xl text-sm font-semibold bg-club-verde-claro/10 text-muted-foreground cursor-not-allowed border border-club-verde-claro/20">
              Pedidos no habilitados
            </button>
          ) : (
            <div className="flex items-center gap-2">
              {/* Stepper de unidades */}
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={() => setCantidad(c => Math.max(1, c - 1))}
                  disabled={cantidad <= 1}
                  className="p-1.5 rounded-lg border border-club-verde-claro/40 text-foreground hover:border-club-dorado/50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="w-6 text-center text-sm font-bold text-foreground">{cantidad}</span>
                <button
                  onClick={() => setCantidad(c => Math.min(producto.stock, c + 1))}
                  disabled={cantidad >= producto.stock}
                  className="p-1.5 rounded-lg border border-club-verde-claro/40 text-foreground hover:border-club-dorado/50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Botón agregar */}
              <motion.button
                onClick={handleAgregar}
                whileTap={{ scale: 0.97 }}
                className={cn(
                  'flex-1 py-2.5 rounded-xl text-sm font-semibold flex items-center justify-center gap-1.5 transition-all duration-200',
                  feedback
                    ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                    : 'bg-club-dorado/15 text-club-dorado border border-club-dorado/30 hover:bg-club-dorado/25'
                )}
              >
                {feedback
                  ? <><CheckCircle2 className="w-4 h-4" /> Agregado</>
                  : <><Plus className="w-4 h-4" /> Agregar</>
                }
              </motion.button>
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}
