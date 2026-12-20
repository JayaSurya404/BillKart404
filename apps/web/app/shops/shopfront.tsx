export function Shopfront() {
  return (
    <svg
      aria-hidden="true"
      className="dashArt"
      viewBox="0 0 360 220"
      fill="none"
    >
      <circle cx="202" cy="174" r="165" fill="#47b297" opacity=".18" />
      <circle
        cx="202"
        cy="174"
        r="148"
        stroke="#80d9b1"
        opacity=".4"
        strokeDasharray="3 6"
      />
      <circle cx="250" cy="70" r="42" fill="#ffcb63" />
      <path
        d="M43 217V132H80V105H124V220M270 220V121H320V159H349V220"
        fill="#25846c"
      />
      <path
        d="M59 150V176M76 150V176M296 142V179M313 169V194"
        stroke="#5ebd98"
        strokeWidth="8"
        strokeDasharray="9 5"
      />
      <rect x="109" y="64" width="141" height="153" rx="7" fill="#9fedd0" />
      <rect x="120" y="77" width="118" height="7" rx="3" fill="#007d60" />
      <path d="M109 93H250L268 128H91Z" fill="#fff7df" />
      {[0, 1, 2, 3].map((i) => (
        <path
          key={i}
          d={`M${109 + i * 40.3} 93h20.15L${116.3 + 50.6 * i} 128h-25.3Z`}
          fill="#12af7f"
        />
      ))}
      {Array.from({ length: 7 }, (_, i) => (
        <path
          key={i}
          d={`M${91 + i * 25.3} 127v2a12.65 12.65 0 0 0 25.3 0v-2`}
          fill={i % 2 ? "#f5e8c8" : "#079267"}
        />
      ))}
      <path d="M122 220V152H160V220M172 152H236V196H172Z" fill="#07584c" />
      <path
        d="M132 183L151 164M184 178L198 164M196 183L215 164"
        stroke="#8cd9c6"
        opacity=".55"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <path
        d="M255 215Q231 159 266 181Q267 132 286 160Q296 174 281 190Q316 168 292 207Z"
        fill="#68d6a9"
      />
      <path d="M252 197H294L289 224H257Z" fill="#ffc65f" />
      <path
        d="M58 83h23m-11 -11v22M305 96h14m-7 -7v14"
        stroke="#b7f9d4"
        strokeWidth="4"
        strokeLinecap="round"
      />
    </svg>
  );
}
