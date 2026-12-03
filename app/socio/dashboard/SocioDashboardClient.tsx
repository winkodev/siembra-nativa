'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import Link from 'next/link';
import Image from 'next/image';
import {
  Leaf, ShoppingBag, AlertTriangle, ArrowRight, Newspaper,
  FileText, Shield, CheckCircle2, Clock, XCircle, UserRound, ChevronDown,
  ScrollText, Lock,
} from 'lucide-react';
import type { Profile, Newsletter } from '@/lib/types/database';
import { NovedadTarjeta, NovedadModal } from '@/components/newsletter/Novedad';
import { marcarNewsletterVisto } from '@/app/actions/newsletter';
import { formatFecha, diasHasta, cn, estadoEfectivoReprocann, pasosSocio } from '@/lib/utils';

const stagger = { hidden: {}, visible: { transition: { staggerChildren: 0.08 } } };
const fadeUp  = { hidden: { opacity: 0, y: 12 }, visible: { opacity: 1, y: 0, transition: { duration: 0.35 } } };

interface Props {
  profile:        Profile;
  novedades:      Newsletter[];   // publicadas, de la más nueva a la más vieja
  vistas:         string[];       // ids que el socio ya abrió
  yaPidio:        boolean;        // ya hizo pedidos: la dirección sin validar no lo frena
}


/* Config visual por estado REPROCANN */
const estadoConfig = {
  aprobado:  {
    border:  'border-emerald-500/40',
    label:   'Aprobado',
    badge:   'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30',
    icon:    CheckCircle2,
    iconCls: 'text-emerald-400',
    desc:    'Visitá tu perfil de socio.',
  },
  pendiente: {
    border:  'border-amber-500/40',
    label:   'En revisión',
    badge:   'bg-amber-500/15 text-amber-400 border border-amber-500/30',
    icon:    Clock,
    iconCls: 'text-amber-400',
    desc:    'Tu documentación está siendo revisada por el equipo.',
  },
  rechazado: {
    border:  'border-red-500/40',
    label:   'Rechazado',
    badge:   'bg-red-500/15 text-red-400 border border-red-500/30',
    icon:    XCircle,
    iconCls: 'text-red-400',
    desc:    'Tu certificado fue rechazado. Subí uno nuevo.',
  },
  vencido: {
    border:  'border-gray-500/40',
    label:   'Vencido',
    badge:   'bg-gray-500/15 text-gray-400 border border-gray-500/30',
    icon:    AlertTriangle,
    iconCls: 'text-gray-400',
    desc:    'Tu certificado venció. Renovalo para seguir haciendo pedidos.',
  },
};

export function SocioDashboardClient({ profile, novedades, vistas, yaPidio }: Props) {
  // Novedades: se muestran las últimas y al tocar una se abre completa
  const [abierta, setAbierta] = useState<Newsletter | null>(null);
  const [leidas, setLeidas] = useState(() => new Set(vistas));
  const [verTodas, setVerTodas] = useState(false);
  const abrir = (n: Newsletter) => {
    setAbierta(n);
    if (!leidas.has(n.id)) { setLeidas(s => new Set(s).add(n.id)); marcarNewsletterVisto(n.id); }
  };
  // Credencial REPROCANN de fondo (se oculta sola si el archivo no existe)
  const [credencialOk, setCredencialOk] = useState(true);

  // Pasos para comprar: perfil completo (con dirección validada) y términos, en cualquier orden.
  // Con los dos se habilita la tienda; después se le pide el REPROCANN.
  const pasos          = pasosSocio(profile, yaPidio);
  const certCargado    = pasos.reprocann;
  // Estado efectivo: vencido por fecha aunque el cron todavía no lo haya marcado
  const estadoRep      = estadoEfectivoReprocann(profile.reprocann_estado, profile.reprocann_vencimiento);
  const aprobado       = estadoRep === 'aprobado';

  const faltaPerfil = [!pasos.datos && 'DNI y teléfono', !pasos.direccion && 'tu dirección elegida de la lista'].filter(Boolean).join(' y ');
  const alertas = [
    !pasos.perfil && {
      key:   'perfil',
      Icon:  UserRound,
      texto: `Completá tu perfil: falta ${faltaPerfil}.`,
      cta:   'Completar perfil',
      href:  '/socio/perfil',
    },
    !pasos.terminos && {
      key:   'terminos',
      Icon:  ScrollText,
      texto: 'Aceptá los términos y condiciones.',
      cta:   'Ver términos',
      href:  '/socio/perfil#terminos',
    },
    // Ya compra, pero con la dirección sin validar
    pasos.perfil && !pasos.validada && {
      key:   'direccion',
      Icon:  UserRound,
      texto: 'Validá tu dirección: buscala y elegila de la lista. Podés sumar piso e indicaciones para la entrega.',
      cta:   'Validar dirección',
      href:  '/socio/perfil',
    },
    pasos.habilitado && !certCargado && {
      key:   'cert',
      Icon:  FileText,
      texto: 'Ya podés hacer pedidos. Cargá tu trámite de REPROCANN en tu perfil.',
      cta:   'Cargar REPROCANN',
      href:  '/socio/perfil#certificado',
    },
  ].filter(Boolean) as { key: string; Icon: React.ElementType; texto: string; cta: string; href: string }[];

  // Sin revisión del club: "pendiente" es cargado o sin cargar
  const base    = estadoConfig[estadoRep] ?? estadoConfig.pendiente;
  const estado  = estadoRep !== 'pendiente' ? base
    : certCargado ? { ...base, label: 'Cargado', desc: 'Tu trámite REPROCANN está cargado.' }
    : { ...base, label: 'Sin cargar', desc: 'Cargá tu trámite REPROCANN en tu perfil.' };
  const EstIcon = estado.icon;

  // Alerta de vencimiento del REPROCANN
  const diasParaVencer = profile.reprocann_vencimiento ? diasHasta(profile.reprocann_vencimiento) : null;
  const reprocannVencido  = estadoRep === 'vencido';
  const reprocannPorVencer = aprobado && diasParaVencer !== null && diasParaVencer >= 0 && diasParaVencer <= 90;

  return (
    <motion.div variants={stagger} initial="hidden" animate="visible" className="space-y-5">

      {/* Bienvenida */}
      <motion.div variants={fadeUp}>
        <p className="text-muted-foreground text-xs uppercase tracking-widest mb-1">Bienvenido</p>
        <h1 className="font-avigea text-4xl text-foreground leading-tight">
          Hola, <span className="text-gradient-dorado">{profile.nombre.split(' ')[0]}</span>
        </h1>
        <div className="divider-dorado mt-3" />
      </motion.div>

      {/* Alertas contextuales — estilo barra izquierda */}
      {alertas.map(({ key, Icon, texto, cta, href }) => (
        <motion.div key={key} variants={fadeUp}>
          {/* Toda la tarjeta es clickeable, no solo el CTA */}
          <Link
            href={href}
            className="group flex items-center gap-3 px-4 py-3 rounded-xl bg-amber-500/8 border border-amber-500/20 border-l-[3px] border-l-amber-400 hover:bg-amber-500/15 hover:border-amber-500/35 transition-colors"
          >
            <Icon className="w-4 h-4 text-amber-400 shrink-0" />
            <p className="text-amber-200/80 text-sm flex-1">{texto}</p>
            <span className="text-club-dorado text-xs font-semibold group-hover:text-club-dorado/70 transition-colors shrink-0 flex items-center gap-1">
              {cta} <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
            </span>
          </Link>
        </motion.div>
      ))}

      {/* Banner de vencimiento REPROCANN */}
      {reprocannVencido && (
        <motion.div
          variants={fadeUp}
          className="flex items-center gap-3 px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/25 border-l-[3px] border-l-red-400"
        >
          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
          <p className="text-red-200/90 text-sm flex-1">
            Tu REPROCANN está <span className="font-semibold">vencido</span>. Cargá el trámite nuevo en tu perfil.
          </p>
          <Link href="/socio/perfil" className="text-club-dorado text-xs font-semibold hover:text-club-dorado/70 transition-colors shrink-0 flex items-center gap-1">
            Renovar <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </motion.div>
      )}
      {reprocannPorVencer && (
        <motion.div
          variants={fadeUp}
          className="flex items-center gap-3 px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/25 border-l-[3px] border-l-amber-400"
        >
          <Clock className="w-4 h-4 text-amber-400 shrink-0" />
          <p className="text-amber-200/90 text-sm flex-1">
            Tu REPROCANN vence en <span className="font-semibold">{diasParaVencer} {diasParaVencer === 1 ? 'día' : 'días'}</span>. Renovalo para seguir haciendo pedidos.
          </p>
          <Link href="/socio/perfil" className="text-club-dorado text-xs font-semibold hover:text-club-dorado/70 transition-colors shrink-0 flex items-center gap-1">
            Renovar <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </motion.div>
      )}

      {/* Grid principal: estado + acciones rápidas */}
      <motion.div variants={fadeUp} className="grid grid-cols-1 sm:grid-cols-3 gap-4">

        {/* Card REPROCANN: toda la card es un botón al perfil del socio */}
        <Link
          href="/socio/perfil"
          className={cn('relative overflow-hidden glass-card !bg-[#04231f]/95 border group hover:border-club-dorado/40 hover:shadow-dorado-sm transition-all duration-300', estado.border)}
        >
          {credencialOk && (
            /* Credencial en la mitad derecha, fundida en su borde izquierdo */
            <div className="absolute inset-y-0 right-0 w-1/2 overflow-hidden">
              <Image
                src="/images/reprocann.jpg"
                alt=""
                fill
                className="object-cover group-hover:scale-105 transition-transform duration-700 ease-out"
                onError={() => setCredencialOk(false)}
              />
              {/* Fundido largo y suave hacia la foto */}
              <div className="absolute inset-0 bg-gradient-to-r from-[#04231f] from-0% via-[#04231f]/55 via-40% to-transparent to-95%" />
            </div>
          )}

          <div className="relative z-10 p-5 flex flex-col gap-4 h-full">
            <div className="flex flex-col items-start gap-2">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-club-dorado" />
                <span className="text-sm font-semibold text-foreground/80">REPROCANN</span>
              </div>
              <span className={cn('inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold', estado.badge)}>
                <EstIcon className="w-3.5 h-3.5" />
                {estado.label}
              </span>
            </div>

            <p className="text-xs text-muted-foreground leading-relaxed flex-1">{estado.desc}</p>

            {profile.reprocann_vencimiento && (
              <p className="text-xs text-muted-foreground mt-auto">
                Vence: <span className="text-foreground font-medium">{formatFecha(profile.reprocann_vencimiento)}</span>
              </p>
            )}
          </div>
        </Link>

        {/* Acceso rápido — Catálogo: el verde se funde con la foto. Bloqueado hasta completar los pasos */}
        <Link
          href="/socio/tienda"
          className={cn('relative overflow-hidden rounded-xl border bg-[#04231f]/95 transition-all duration-300 group min-h-[11rem] flex',
            pasos.habilitado ? 'border-white/5 hover:border-club-dorado/40 hover:shadow-dorado-sm' : 'border-red-500/25 grayscale-[70%]')}
        >
          {!pasos.habilitado && (
            <span className="absolute top-3 right-3 z-20 flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/70 text-red-300 text-[11px] font-semibold">
              <Lock className="w-3 h-3" /> Bloqueado
            </span>
          )}
          {/* Foto en la mitad derecha, fundida en su borde izquierdo */}
          <div className="absolute inset-y-0 right-0 w-1/2 overflow-hidden">
            <Image
              src="/images/fondo-boton-catalogo.png"
              alt=""
              fill
              className="object-cover group-hover:scale-110 transition-transform duration-700 ease-out"
            />
            {/* Fundido largo y suave hacia la foto */}
            <div className="absolute inset-0 bg-gradient-to-r from-[#04231f] from-0% via-[#04231f]/55 via-40% to-transparent to-95%" />
          </div>

          <div className="relative z-10 p-5 flex flex-col gap-3 w-3/5">
            <div className="w-10 h-10 rounded-xl bg-club-dorado/15 border border-club-dorado/25 backdrop-blur-sm flex items-center justify-center text-club-dorado group-hover:bg-club-dorado/30 transition-colors">
              <Leaf className="w-5 h-5" />
            </div>
            <div className="flex-1">
              <p className="font-avigea text-2xl text-foreground">Catálogo 2026</p>
              <p className="text-muted-foreground text-xs mt-0.5">Acá hacés tu pedido: elegí genéticas y productos</p>
            </div>
            {pasos.habilitado ? (
              <span className="flex items-center gap-1 text-xs font-semibold text-club-dorado mt-auto">
                Hacer un pedido <ArrowRight className="w-3.5 h-3.5" />
              </span>
            ) : (
              <span className="flex items-center gap-1 text-xs font-semibold text-red-300 mt-auto">
                <Lock className="w-3.5 h-3.5" /> Completá los pasos de arriba para pedir
              </span>
            )}
          </div>
        </Link>

        {/* Acceso rápido — Pedidos: mismo lenguaje, ícono gigante fantasma */}
        <Link
          href="/socio/pedidos"
          className="relative overflow-hidden rounded-xl border border-white/5 bg-[#04231f]/95 hover:border-club-dorado/40 hover:shadow-dorado-sm transition-all duration-300 group min-h-[11rem] flex"
        >
          {/* Foto en la mitad derecha, fundida en su borde izquierdo */}
          <div className="absolute inset-y-0 right-0 w-1/2 overflow-hidden">
            <Image
              src="/images/pedidos.jpg"
              alt=""
              fill
              className="object-cover group-hover:scale-110 transition-transform duration-700 ease-out"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#04231f] from-0% via-[#04231f]/55 via-40% to-transparent to-95%" />
          </div>

          <div className="relative z-10 p-5 flex flex-col gap-3 w-3/5">
            <div className="w-10 h-10 rounded-xl bg-club-dorado/15 border border-club-dorado/25 flex items-center justify-center text-club-dorado group-hover:bg-club-dorado/30 transition-colors">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <div className="flex-1">
              <p className="font-avigea text-2xl text-foreground">Mis pedidos</p>
              <p className="text-muted-foreground text-xs mt-0.5">Historial y estados</p>
            </div>
            <span className="flex items-center gap-1 text-xs font-semibold text-club-dorado mt-auto">
              Ver historial <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </div>
        </Link>

      </motion.div>

      {/* Las notificaciones viven en la campana del header (NotificacionesBell) */}

      {/* Novedades del club: las últimas publicadas; al tocar una se abre completa */}
      {novedades.length > 0 && (
        <motion.section variants={fadeUp} className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-club-dorado text-xs font-semibold uppercase tracking-widest">
              <Newspaper className="w-4 h-4" /> Novedades del club
            </h2>
            {novedades.length > 3 && (
              <button onClick={() => setVerTodas(v => !v)} className="text-club-dorado text-xs font-semibold hover:text-club-dorado/80 flex items-center gap-1">
                {verTodas ? 'Ver menos' : `Ver todas (${novedades.length})`}
                <ChevronDown className={cn('w-3.5 h-3.5 transition-transform', verTodas && 'rotate-180')} />
              </button>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {(verTodas ? novedades : novedades.slice(0, 3)).map(n => (
              <NovedadTarjeta key={n.id} novedad={n} nueva={!leidas.has(n.id)} onClick={() => abrir(n)} />
            ))}
          </div>
        </motion.section>
      )}
      {abierta && <NovedadModal novedad={abierta} onClose={() => setAbierta(null)} />}


    </motion.div>
  );
}
