import React, { useState, useEffect, useMemo } from 'react';

// Cambia a true si deseas probarlo fuera de diciembre
const FORCE_CHRISTMAS = false;

const isChristmasSeason = () => {
  if (FORCE_CHRISTMAS) return true;
  return new Date().getMonth() === 11; // 11 = Diciembre (se apaga solo el 1 de enero)
};

// Cuenta regresiva dinámica para Navidad y Año Nuevo
const getHolidayMessage = () => {
  const now = new Date();
  const month = now.getMonth();
  const day = now.getDate();

  if (month === 11) {
    if (day < 24) {
      const daysLeft = 25 - day;
      return `Faltan ${daysLeft} ${daysLeft === 1 ? 'día' : 'días'} para Navidad`;
    }
    if (day === 24) return '¡Feliz Nochebuena!';
    if (day === 25) return '¡Feliz Navidad!';
    if (day < 31) {
      const daysToNewYear = 32 - day;
      return `Faltan ${daysToNewYear} días para Año Nuevo`;
    }
    return '¡Feliz Fin de Año!';
  }
  return '¡Felices Fiestas!';
};

const SANTA_HAT_SVG =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 36 36'%3E%3Cpath d='M5 24 C9 7, 23 3, 32 14 C26 14, 23 19, 25 24 Z' fill='%23DC2626' stroke='%23991B1B' stroke-width='1'/%3E%3Crect x='3' y='22' width='24' height='6' rx='3' fill='%23FFFFFF'/%3E%3Ccircle cx='32' cy='15' r='4' fill='%23FFFFFF'/%3E%3C/svg%3E\")";

const BULB_PALETTE = [
  { color: '#FF3B30', glow: 'rgba(255, 59, 48, 0.95)' },   // Rojo intenso
  { color: '#FFD60A', glow: 'rgba(255, 214, 10, 0.95)' },  // Dorado cálido
  { color: '#34C759', glow: 'rgba(52, 199, 89, 0.95)' },   // Verde pino brillante
  { color: '#38BDF8', glow: 'rgba(56, 189, 248, 0.95)' },  // Azul hielo
  { color: '#F59E0B', glow: 'rgba(245, 158, 11, 0.95)' }   // Ámbar navideño
];

const SNOW_CHARS = ['❄', '❅', '❆', '✦', '•'];

export default function ChristmasTheme() {
  const activeSeason = isChristmasSeason();

  // Modos: 'full' (todo), 'lite' (solo nieve y colores), 'off' (apagado)
  const [mode, setMode] = useState(() => {
    return localStorage.getItem('globalgps_xmas_mode') || 'full';
  });

  const [showBanner, setShowBanner] = useState(() => {
    return !sessionStorage.getItem('globalgps_xmas_banner_closed');
  });

  const [showMenu, setShowMenu] = useState(false);
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Copos de nieve multicapa con buen contraste tanto en mapa claro como en fondo oscuro
  const snowflakes = useMemo(() => {
    const count = isMobile ? 28 : 48;
    return Array.from({ length: count }, (_, idx) => {
      const layer = idx % 3; // 0: fondo, 1: medio, 2: primer plano
      return {
        id: idx,
        char: SNOW_CHARS[idx % SNOW_CHARS.length],
        left: `${(idx * (100 / count) + (idx % 5) * 1.9) % 99}%`,
        size: layer === 2 ? 15 + (idx % 5) : layer === 1 ? 10 + (idx % 4) : 7 + (idx % 3),
        duration: layer === 2 ? 7 + (idx % 4) : layer === 1 ? 10 + (idx % 5) : 14 + (idx % 6),
        delay: -(idx * 0.85),
        opacity: layer === 2 ? 0.9 : layer === 1 ? 0.72 : 0.5,
        drift: idx % 2 === 0 ? 28 : -28,
        isGold: idx % 9 === 0
      };
    });
  }, [isMobile]);

  const bulbs = useMemo(() => {
    const count = isMobile ? 11 : 22;
    return Array.from({ length: count }, (_, idx) => {
      const item = BULB_PALETTE[idx % BULB_PALETTE.length];
      // Efecto de curva colgante
      const drop = idx % 2 === 0 ? 11 : 17;
      return {
        id: idx,
        ...item,
        drop,
        delay: (idx % 5) * 0.35
      };
    });
  }, [isMobile]);

  if (!activeSeason) return null;

  const isActive = mode !== 'off';
  const isFull = mode === 'full';
  const holidayText = getHolidayMessage();

  const changeMode = (newMode) => {
    setMode(newMode);
    localStorage.setItem('globalgps_xmas_mode', newMode);
    setShowMenu(false);
  };

  const closeBanner = () => {
    sessionStorage.setItem('globalgps_xmas_banner_closed', 'true');
    setShowBanner(false);
  };

  return (
    <>
      <style>{`
        @keyframes xmas-fall {
          0% {
            transform: translate3d(0, -10vh, 0) rotate(0deg);
          }
          50% {
            transform: translate3d(var(--xmas-drift, 24px), 50vh, 0) rotate(180deg);
          }
          100% {
            transform: translate3d(0, 108vh, 0) rotate(360deg);
          }
        }

        @keyframes xmas-bulb-glow {
          0%, 100% {
            opacity: 0.45;
            transform: scale(0.88);
            filter: brightness(0.85);
          }
          50% {
            opacity: 1;
            transform: scale(1.18);
            filter: brightness(1.35);
          }
        }

        @keyframes xmas-swing {
          0%, 100% { transform: rotate(-6deg); }
          50% { transform: rotate(6deg); }
        }

        @keyframes xmas-sleigh-fly {
          0% {
            transform: translate3d(-240px, 28px, 0) rotate(-4deg);
            opacity: 0;
          }
          6% { opacity: 0.95; }
          45% {
            transform: translate3d(48vw, 6px, 0) rotate(2deg);
            opacity: 0.95;
          }
          88% { opacity: 0.95; }
          100% {
            transform: translate3d(115vw, 34px, 0) rotate(-3deg);
            opacity: 0;
          }
        }

        @keyframes xmas-banner-in {
          from { opacity: 0; transform: translate(-50%, -14px) scale(0.95); }
          to { opacity: 1; transform: translate(-50%, 0) scale(1); }
        }

        @keyframes xmas-shimmer {
          0% { background-position: -200% center; }
          100% { background-position: 200% center; }
        }

        ${isActive ? `
          /* === TRANSFORMACIÓN VISUAL NAVIDEÑA DE LA PLATAFORMA === */

          /* Sidebar corporativo vestido de Navidad (rojo vino + verde pino + borde dorado) */
          .sidebar {
            background: linear-gradient(180deg, #450A0A 0%, #1F1215 48%, #063426 100%) !important;
            border-right: 2px solid rgba(251, 191, 36, 0.55) !important;
            box-shadow: 3px 0 22px rgba(220, 38, 38, 0.3) !important;
          }

          /* Pestaña activa dentro del sidebar en rojo navideño con borde dorado */
          .sidebar .nav-menu > div[style*="rgb(37, 99, 235)"],
          .sidebar .nav-menu > div[style*="#2563EB"] {
            background: linear-gradient(135deg, #DC2626 0%, #B91C1C 100%) !important;
            box-shadow: 0 0 12px rgba(251, 191, 36, 0.65), inset 0 0 0 1px rgba(253, 224, 71, 0.6) !important;
          }

          /* Logo del sidebar con gorrito navideño destacado */
          .logo-container {
            position: relative !important;
            padding-top: 6px;
          }

          .logo-container::after {
            content: '';
            position: absolute;
            top: -9px;
            right: -1px;
            width: 24px;
            height: 24px;
            background-image: ${SANTA_HAT_SVG};
            background-size: contain;
            background-repeat: no-repeat;
            pointer-events: none;
            transform: rotate(14deg);
            filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.75));
          }

          /* Marco dorado suave en el borde interno de la vista principal */
          .main-content::before {
            content: '';
            position: fixed;
            inset: 0;
            pointer-events: none;
            z-index: 41000;
            box-shadow: inset 0 0 38px rgba(185, 28, 28, 0.22), inset 0 4px 18px rgba(251, 191, 36, 0.16);
          }

          /* Menú de usuario y tarjetas oscuras con acento dorado festivo */
          .user-menu-dropdown {
            border: 1.5px solid rgba(251, 191, 36, 0.5) !important;
            box-shadow: 0 8px 25px rgba(185, 28, 28, 0.4) !important;
          }

          /* Resplandor navideño en el logo principal (Login y Dashboard) */
          img[src="/logo.png"] {
            filter: drop-shadow(0 0 10px rgba(251, 191, 36, 0.6)) drop-shadow(0 0 18px rgba(220, 38, 38, 0.35)) !important;
          }

          /* Scrollbar navideño */
          ::-webkit-scrollbar {
            width: 7px;
            height: 7px;
          }
          ::-webkit-scrollbar-track {
            background: #0F172A;
          }
          ::-webkit-scrollbar-thumb {
            background: linear-gradient(180deg, #DC2626, #F59E0B, #059669);
            border-radius: 999px;
          }

          @media (max-width: 768px) {
            .sidebar {
              background: linear-gradient(90deg, #450A0A 0%, #1F1215 50%, #063426 100%) !important;
              border-right: none !important;
              border-top: 2px solid rgba(251, 191, 36, 0.6) !important;
            }
          }
        ` : ''}
      `}</style>

      {/* 1. GUIRNALDA DE PINO + CABLE CURVO + BOMBILLOS GRANDES BRILLANTES */}
      {isFull && (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            top: 0,
            left: isMobile ? 0 : '35px',
            right: 0,
            height: isMobile ? '36px' : '46px',
            zIndex: 46000,
            pointerEvents: 'none',
            overflow: 'hidden'
          }}
        >
          {/* Follaje de pino SVG con bayas rojas y estrellas doradas */}
          <svg
            viewBox="0 0 1200 44"
            preserveAspectRatio="none"
            style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: isMobile ? '22px' : '28px' }}
          >
            <defs>
              <linearGradient id="pineGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#064E3B" />
                <stop offset="65%" stopColor="#065F46" />
                <stop offset="100%" stopColor="#047857" />
              </linearGradient>
            </defs>
            {/* Guirnalda ondulada de pino */}
            <path
              d="M0,0 L1200,0 L1200,14 Q1150,32 1100,14 Q1050,32 1000,14 Q950,32 900,14 Q850,32 800,14 Q750,32 700,14 Q650,32 600,14 Q550,32 500,14 Q450,32 400,14 Q350,32 300,14 Q250,32 200,14 Q150,32 100,14 Q50,32 0,14 Z"
              fill="url(#pineGrad)"
              opacity="0.92"
            />
            {/* Cinta dorada entrelazada */}
            <path
              d="M0,11 Q50,25 100,11 T200,11 T300,11 T400,11 T500,11 T600,11 T700,11 T800,11 T900,11 T1000,11 T1100,11 T1200,11"
              fill="none"
              stroke="#FBBF24"
              strokeWidth="2.4"
              strokeDasharray="10 8"
              opacity="0.9"
            />
            {/* Bayas rojas de muérdago */}
            {[50, 150, 250, 350, 450, 550, 650, 750, 850, 950, 1050, 1150].map((x) => (
              <g key={x}>
                <circle cx={x - 4} cy="16" r="3" fill="#EF4444" />
                <circle cx={x + 2} cy="18" r="3" fill="#DC2626" />
                <circle cx={x - 1} cy="12" r="2.6" fill="#F87171" />
              </g>
            ))}
          </svg>

          {/* Fila de bombillos colgantes con halo intenso */}
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              display: 'flex',
              justifyContent: 'space-around',
              alignItems: 'flex-start',
              padding: '0 8px'
            }}
          >
            {bulbs.map((bulb) => (
              <div
                key={bulb.id}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  marginTop: `${isMobile ? bulb.drop - 4 : bulb.drop}px`
                }}
              >
                {/* Casquillo */}
                <div style={{ width: '5px', height: '5px', backgroundColor: '#1E293B', borderRadius: '1px', border: '0.5px solid #94A3B8' }} />
                {/* Bombillo */}
                <div
                  style={{
                    width: isMobile ? '9px' : '11px',
                    height: isMobile ? '13px' : '16px',
                    borderRadius: '50% 50% 60% 60%',
                    background: `radial-gradient(circle at 35% 30%, #FFFFFF 0%, ${bulb.color} 55%, ${bulb.color} 100%)`,
                    boxShadow: `0 0 10px ${bulb.glow}, 0 0 22px ${bulb.glow}`,
                    animation: `xmas-bulb-glow 1.9s ease-in-out ${bulb.delay}s infinite`
                  }}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2. ESFERAS NAVIDEÑAS COLGANTES EN LAS ESQUINAS (SOLO ESCRITORIO PARA NO SATURAR MÓVIL) */}
      {isFull && !isMobile && (
        <>
          {/* Adorno colgante izquierdo (sobre el mapa, sin estorbar controles en top:80px) */}
          <div
            aria-hidden="true"
            style={{
              position: 'fixed',
              top: '18px',
              left: '58px',
              zIndex: 45500,
              pointerEvents: 'none',
              display: 'flex',
              gap: '14px'
            }}
          >
            <div style={{ transformOrigin: 'top center', animation: 'xmas-swing 3.8s ease-in-out infinite' }}>
              <svg width="30" height="58" viewBox="0 0 30 58">
                <line x1="15" y1="0" x2="15" y2="24" stroke="#FBBF24" strokeWidth="1.5" />
                <rect x="11" y="22" width="8" height="5" rx="1.5" fill="#F59E0B" />
                <defs>
                  <radialGradient id="redBall" cx="35%" cy="30%" r="65%">
                    <stop offset="0%" stopColor="#FCA5A5" />
                    <stop offset="45%" stopColor="#DC2626" />
                    <stop offset="100%" stopColor="#7F1D1D" />
                  </radialGradient>
                </defs>
                <circle cx="15" cy="40" r="13" fill="url(#redBall)" stroke="#FBBF24" strokeWidth="1" />
                <path d="M5,40 Q15,46 25,40" fill="none" stroke="#FDE047" strokeWidth="1.8" />
                <circle cx="15" cy="34" r="1.6" fill="#FEF08A" />
              </svg>
            </div>
            <div style={{ transformOrigin: 'top center', animation: 'xmas-swing 4.6s ease-in-out 0.6s infinite' }}>
              <svg width="24" height="44" viewBox="0 0 24 44">
                <line x1="12" y1="0" x2="12" y2="16" stroke="#FBBF24" strokeWidth="1.3" />
                <rect x="9" y="15" width="6" height="4" rx="1" fill="#FDE047" />
                <defs>
                  <radialGradient id="goldBall" cx="35%" cy="30%" r="65%">
                    <stop offset="0%" stopColor="#FEF9C3" />
                    <stop offset="50%" stopColor="#F59E0B" />
                    <stop offset="100%" stopColor="#92400E" />
                  </radialGradient>
                </defs>
                <circle cx="12" cy="30" r="10" fill="url(#goldBall)" stroke="#FEF08A" strokeWidth="0.9" />
              </svg>
            </div>
          </div>

          {/* Adorno colgante superior derecho (desplazado a la izquierda del panel flotante) */}
          <div
            aria-hidden="true"
            style={{
              position: 'fixed',
              top: '18px',
              right: '412px',
              zIndex: 45500,
              pointerEvents: 'none',
              display: 'flex',
              gap: '12px'
            }}
          >
            <div style={{ transformOrigin: 'top center', animation: 'xmas-swing 4.2s ease-in-out 0.3s infinite' }}>
              <svg width="28" height="54" viewBox="0 0 28 54">
                <line x1="14" y1="0" x2="14" y2="20" stroke="#FBBF24" strokeWidth="1.5" />
                <rect x="10" y="19" width="8" height="4.5" rx="1.2" fill="#F59E0B" />
                <defs>
                  <radialGradient id="greenBall" cx="35%" cy="30%" r="65%">
                    <stop offset="0%" stopColor="#6EE7B7" />
                    <stop offset="50%" stopColor="#059669" />
                    <stop offset="100%" stopColor="#064E3B" />
                  </radialGradient>
                </defs>
                <circle cx="14" cy="36" r="12" fill="url(#greenBall)" stroke="#FBBF24" strokeWidth="1" />
                <path d="M5,36 Q14,42 23,36" fill="none" stroke="#FDE047" strokeWidth="1.6" />
              </svg>
            </div>
          </div>
        </>
      )}

      {/* 3. TRINEO DE SANTA CRUZANDO EL CIELO PERIÓDICAMENTE */}
      {isFull && (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            top: isMobile ? '36px' : '46px',
            left: 0,
            zIndex: 44500,
            pointerEvents: 'none',
            willChange: 'transform',
            animation: 'xmas-sleigh-fly 28s linear 2s infinite',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            filter: 'drop-shadow(0 0 10px rgba(251, 191, 36, 0.85))'
          }}
        >
          <span style={{ fontSize: '12px', color: '#FDE047', letterSpacing: '3px', opacity: 0.9 }}>✦ · ✧ · ✦</span>
          <span style={{ fontSize: isMobile ? '18px' : '22px' }}>🛷🎅</span>
          <span style={{ fontSize: isMobile ? '16px' : '20px' }}>🦌🦌</span>
        </div>
      )}

      {/* 4. NIEVE INTENSA MULTICAPA (VISIBLE EN MAPAS CLAROS Y MODO OSCURO) */}
      {isActive && (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 42000,
            pointerEvents: 'none',
            overflow: 'hidden'
          }}
        >
          {snowflakes.map((flake) => (
            <span
              key={flake.id}
              style={{
                position: 'absolute',
                top: '-24px',
                left: flake.left,
                fontSize: `${flake.size}px`,
                color: flake.isGold ? '#FDE047' : '#FFFFFF',
                opacity: flake.opacity,
                textShadow: flake.isGold
                  ? '0 0 8px rgba(251, 191, 36, 0.95), 0 1px 3px rgba(0, 0, 0, 0.7)'
                  : '0 0 6px rgba(147, 197, 253, 0.95), 0 1px 3px rgba(15, 23, 42, 0.75)',
                willChange: 'transform',
                '--xmas-drift': `${flake.drift}px`,
                animation: `xmas-fall ${flake.duration}s linear ${flake.delay}s infinite`
              }}
            >
              {flake.char}
            </span>
          ))}
        </div>
      )}

      {/* 5. BANNER FESTIVO CON CUENTA REGRESIVA EN VIVO */}
      {isActive && showBanner && (
        <div
          style={{
            position: 'fixed',
            top: isMobile ? '34px' : '40px',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 60000,
            background: 'linear-gradient(90deg, rgba(153, 27, 27, 0.96) 0%, rgba(127, 29, 29, 0.96) 35%, rgba(6, 78, 59, 0.96) 100%)',
            backdropFilter: 'blur(12px)',
            border: '1.5px solid #FBBF24',
            borderRadius: '999px',
            padding: isMobile ? '7px 12px' : '8px 18px',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            boxShadow: '0 10px 28px rgba(0, 0, 0, 0.65), 0 0 18px rgba(251, 191, 36, 0.35)',
            maxWidth: '92vw',
            animation: 'xmas-banner-in 0.35s ease-out'
          }}
        >
          <span style={{ fontSize: isMobile ? '16px' : '18px', flexShrink: 0 }}>🎅🎄</span>
          <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', alignItems: isMobile ? 'flex-start' : 'center', gap: isMobile ? '1px' : '10px', overflow: 'hidden' }}>
            <span style={{ color: '#FFFFFF', fontSize: isMobile ? '11px' : '12.5px', fontWeight: '700', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              ¡<span style={{ color: '#FDE047' }}>Global GPS Monitor</span> te desea Feliz Navidad!
            </span>
            <span
              style={{
                backgroundColor: 'rgba(251, 191, 36, 0.22)',
                border: '1px solid rgba(253, 224, 71, 0.65)',
                color: '#FEF08A',
                fontSize: '10px',
                fontWeight: '800',
                padding: '2px 8px',
                borderRadius: '999px',
                whiteSpace: 'nowrap',
                letterSpacing: '0.3px'
              }}
            >
              ✨ {holidayText}
            </span>
          </div>
          <button
            onClick={closeBanner}
            title="Cerrar saludo navideño"
            style={{
              background: 'rgba(0,0,0,0.28)',
              border: '1px solid rgba(255,255,255,0.2)',
              color: '#F9FAFB',
              width: '22px',
              height: '22px',
              borderRadius: '50%',
              cursor: 'pointer',
              fontSize: '11px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0
            }}
          >
            ✕
          </button>
        </div>
      )}

      {/* 6. CONTROL FLOTANTE DE MODO NAVIDAD (FULL / SUAVE / APAGADO) */}
      <div
        style={{
          position: 'fixed',
          ...(isMobile
            ? { top: '16px', right: '68px' }
            : { bottom: '92px', left: '50px' }),
          zIndex: 62000
        }}
      >
        <button
          onClick={() => setShowMenu((prev) => !prev)}
          title="Configurar Modo Navidad"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            height: '36px',
            padding: isMobile ? '0 10px' : '0 13px',
            borderRadius: '999px',
            background: isActive
              ? 'linear-gradient(135deg, #DC2626 0%, #991B1B 60%, #065F46 100%)'
              : 'rgba(17, 24, 39, 0.92)',
            border: isActive ? '1.5px solid #FBBF24' : '1px solid #4B5563',
            color: '#FFFFFF',
            fontSize: '12px',
            fontWeight: '800',
            cursor: 'pointer',
            boxShadow: isActive
              ? '0 4px 16px rgba(220, 38, 38, 0.55), 0 0 10px rgba(251, 191, 36, 0.35)'
              : '0 4px 10px rgba(0,0,0,0.45)',
            transition: 'all 0.2s ease'
          }}
        >
          <span style={{ fontSize: '15px' }}>{isActive ? '🎄' : '❄️'}</span>
          {!isMobile && <span>{isActive ? 'Navidad' : 'Normal'}</span>}
        </button>

        {showMenu && (
          <div
            style={{
              position: 'absolute',
              ...(isMobile ? { top: '44px', right: 0 } : { bottom: '44px', left: 0 }),
              width: '190px',
              backgroundColor: 'rgba(17, 24, 39, 0.96)',
              backdropFilter: 'blur(12px)',
              border: '1.5px solid rgba(251, 191, 36, 0.55)',
              borderRadius: '12px',
              padding: '8px',
              boxShadow: '0 12px 28px rgba(0, 0, 0, 0.7)',
              display: 'flex',
              flexDirection: 'column',
              gap: '5px'
            }}
          >
            <div style={{ fontSize: '10px', color: '#FDE047', fontWeight: '800', padding: '2px 6px 4px', borderBottom: '1px solid #1F2937', letterSpacing: '0.5px' }}>
              ✨ AMBIENTE NAVIDEÑO
            </div>
            <button
              onClick={() => changeMode('full')}
              style={{
                textAlign: 'left',
                padding: '8px 10px',
                borderRadius: '8px',
                border: 'none',
                cursor: 'pointer',
                fontSize: '12px',
                fontWeight: '700',
                backgroundColor: mode === 'full' ? '#DC2626' : 'transparent',
                color: mode === 'full' ? '#FFFFFF' : '#D1D5DB'
              }}
            >
              🎅 Navidad Completa
            </button>
            <button
              onClick={() => changeMode('lite')}
              style={{
                textAlign: 'left',
                padding: '8px 10px',
                borderRadius: '8px',
                border: 'none',
                cursor: 'pointer',
                fontSize: '12px',
                fontWeight: '700',
                backgroundColor: mode === 'lite' ? '#059669' : 'transparent',
                color: mode === 'lite' ? '#FFFFFF' : '#D1D5DB'
              }}
            >
              ❄️ Solo Nieve y Colores
            </button>
            <button
              onClick={() => changeMode('off')}
              style={{
                textAlign: 'left',
                padding: '8px 10px',
                borderRadius: '8px',
                border: 'none',
                cursor: 'pointer',
                fontSize: '12px',
                fontWeight: '700',
                backgroundColor: mode === 'off' ? '#374151' : 'transparent',
                color: mode === 'off' ? '#FFFFFF' : '#9CA3AF'
              }}
            >
              🚫 Desactivar Efectos
            </button>
          </div>
        )}
      </div>
    </>
  );
}