// Decorative still life. The marks on the stand do not encode a payment URL.
export function Shop() {
  const spark = "M0 -16 Q2 -2 14 0 Q2 2 0 16 Q-2 2 -14 0 Q-2 -2 0 -16";
  return (
    <svg className="artwork" viewBox="0 0 620 530" aria-hidden="true">
      <defs>
        {[
          ["tote", "#3ed8a9", "#009570", "#005840"],
          ["side", "#00956a", "#005f48", "#003c32"],
          ["coin", "#fff596", "#ffcf44", "#ed8b0c"],
          ["rim", "#efa11d", "#ffda58", "#d77904"],
          ["paper", "#ffffff", "#fbfffd", "#d8eee6"],
          ["stand", "#f0fffa", "#ffffff", "#ddf4ec"],
        ].map(([id, a, b, c]) => (
          <linearGradient key={id} id={id} x2=".8" y2="1">
            <stop stopColor={a} />
            <stop offset=".6" stopColor={b} />
            <stop offset="1" stopColor={c} />
          </linearGradient>
        ))}
        <filter id="soft" x="-55%" y="-55%" width="210%" height="220%">
          <feDropShadow
            dx="1"
            dy="14"
            stdDeviation="12"
            floodColor="#003d33"
            floodOpacity=".18"
          />
        </filter>
        <filter id="blur" x="-50%" y="-200%" width="200%" height="500%">
          <feGaussianBlur stdDeviation="12" />
        </filter>
        <g id="gold">
          <circle cy="8" r="42" fill="url(#rim)" />
          <circle r="42" fill="url(#coin)" stroke="#ffed92" strokeWidth="2" />
          <circle r="34" stroke="#e79a17" strokeWidth="3" fill="none" />
          <path
            d="M-13 -17H13 M-13 -7H13 M-6 -17C12 -17 11 3 -10 3L5 20"
            fill="none"
            stroke="#b86405"
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </defs>
      <ellipse
        cx="330"
        cy="463"
        rx="239"
        ry="16"
        fill="#00634a"
        opacity=".2"
        filter="url(#blur)"
      />
      <g fill="none" stroke="#8fd9bd" opacity=".75">
        <circle cx="325" cy="271" r="211" />
        <circle cx="325" cy="271" r="248" strokeDasharray="3 8" />
      </g>
      <g transform="translate(409 202) rotate(-9)" filter="url(#soft)">
        <path
          d="M40 16V-22C40 -93 120 -93 120 -22V12"
          stroke="#00684e"
          strokeWidth="13"
          fill="none"
        />
        <path d="M0 0L127 10L163 0L151 232L-22 218Z" fill="url(#tote)" />
        <path d="M127 10L163 0L172 208L151 232Z" fill="url(#side)" />
        <path d="M0 0L163 0L127 10Z" fill="#005941" />
        <path
          d="M21 33V-10C21 -80 101 -80 101 -10V39"
          fill="none"
          stroke="#005740"
          strokeWidth="13"
          strokeLinecap="round"
        />
        <path
          d="M19 30V-10C19 -80 99 -80 99 -10V36"
          fill="none"
          stroke="#4ae6b2"
          strokeWidth="9"
          strokeLinecap="round"
        />
        <path
          d="M29 77Q52 122 97 87"
          fill="none"
          stroke="#7ff2c7"
          strokeWidth="9"
          strokeLinecap="round"
        />
      </g>
      <g transform="translate(187 50) rotate(7 128 188)" filter="url(#soft)">
        <path
          d={
            "M0 7 Q0 0 8 0 H248 Q256 0 256 8 V367" +
            "l-8 -8 -8 8".repeat(16) +
            "Z"
          }
          fill="url(#paper)"
          stroke="white"
          strokeWidth="2"
        />
        <g transform="translate(63 39)" fill="#063e33">
          <path
            d="M0 2L3 0L7 2L11 0L15 2L19 0V23L15 21L11 23L7 21L3 23L0 21ZM5 7H14M5 12H14M5 17H10"
            fill="none"
            stroke="#008762"
            strokeWidth="2.6"
            strokeLinejoin="round"
          />
          <text
            x="26"
            y="22"
            fontWeight="850"
            fontSize="28"
            letterSpacing="-1.6"
          >
            BillKart
          </text>
        </g>
        <path
          d="M24 88H232 M24 210H232"
          stroke="#bacfc9"
          strokeDasharray="5 6"
          strokeWidth="2"
        />
        {[115, 148, 181].map((y, i) => (
          <g key={y} fill="#c3d9d2">
            <rect x="28" y={y} width={[102, 77, 121][i]} height="10" rx="5" />
            <rect x="186" y={y} width="42" height="10" rx="5" />
          </g>
        ))}
        <rect x="27" y="234" width="72" height="14" rx="6" fill="#194a40" />
        <rect x="166" y="234" width="62" height="14" rx="6" fill="#194a40" />
        <g fill="#1a4e45">
          {Array.from({ length: 37 }, (_, i) => (
            <rect
              key={i}
              x={42 + i * 4.7}
              y="283"
              width={[1, 3, 2, 4, 1][i % 5]}
              height="38"
            />
          ))}
        </g>
      </g>
      <g transform="translate(425 315)" filter="url(#soft)">
        <circle r="60" fill="white" />
        <circle r="52" fill="url(#tote)" />
        <path
          d="M-24 0L-6 17L25 -17"
          fill="none"
          stroke="white"
          strokeWidth="11"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <g transform="translate(47 258) rotate(-10)" filter="url(#soft)">
        <path d="M20 10L143 12L161 180L30 187Z" fill="url(#side)" />
        <rect x="0" y="5" width="138" height="187" rx="16" fill="#007458" />
        <rect
          width="138"
          height="184"
          rx="15"
          fill="url(#stand)"
          stroke="white"
          strokeWidth="2"
        />
        <g transform="translate(22 24)" fill="#073e36">
          {[
            [0, 0],
            [58, 0],
            [0, 58],
          ].map(([x, y]) => (
            <g key={x + y * 2} transform={`translate(${x} ${y})`}>
              <rect width="36" height="36" rx="5" />
              <rect x="6" y="6" width="24" height="24" fill="white" rx="2" />
              <rect x="12" y="12" width="12" height="12" />
            </g>
          ))}
          <path d="M42 0h10v18H42zm0 24h9v24h12v-6h14v8H70v12H44V50H26v-8h16zM0 42h17v9H0zm83 0h11v21H83zM43 68h9v26h-9zm16 0h18v9H68v9h9v8H59zm25 2h10v9H84zm0 15h10v9H84z" />
        </g>
        <rect x="26" y="139" width="86" height="23" rx="7" fill="#baf1de" />
        <path
          d="M49 150H89"
          stroke="#018a66"
          strokeWidth="5"
          strokeLinecap="round"
        />
      </g>
      <g filter="url(#soft)">
        <use
          href="#gold"
          transform="translate(120 140) rotate(-26) scale(.82)"
        />
        <use
          href="#gold"
          transform="translate(487 415) rotate(14) scale(1.12)"
        />
      </g>
      <path
        d={spark}
        fill="#f9ae19"
        transform="translate(504 79) scale(1.25)"
      />
      <path d={spark} fill="#00a97a" transform="translate(57 212)" />
      <path
        d={spark}
        fill="#ffba22"
        transform="translate(312 465) scale(.78)"
      />
    </svg>
  );
}
