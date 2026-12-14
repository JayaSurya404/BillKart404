// Decorative artwork. The abstract QR shapes contain no encoded payment data.
export function Shop({ tamil }: { tamil: boolean }) {
  return (
    <svg
      className="scene"
      viewBox="0 0 600 500"
      aria-hidden="true"
      fill="none"
      stroke="#103931"
      strokeWidth="3"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <defs>
        <g id="leaf">
          <path fill="#40ae77" d="M0 0 Q-34 -70 1 -103Q38 -54 0 0Z" />
          <path d="M0 0V-70" />
        </g>
        <g id="star" fill="#ffb731">
          <path d="M0 -18Q2 -2 16 0Q2 3 0 18Q-3 3 -16 0Q-2 -2 0 -18Z" />
        </g>
        <g id="glass">
          <path fill="#faf1cf" d="M0 0h32l-4 39H5Z" />
          <path fill="#bf622f" d="M2 9h28l-3 29H6Z" />
          <path stroke="white" d="M9 12l2 18" />
        </g>
      </defs>
      <path
        fill="#d8f3df"
        stroke="none"
        d="M115 440C4 337 39 199 127 161S295 -11 441 49S605 306 533 430Z"
      />
      <circle cx="445" cy="121" r="70" fill="#ffc04b" stroke="none" />
      <ellipse
        cx="308"
        cy="449"
        rx="271"
        ry="17"
        fill="#bddfc9"
        stroke="none"
      />
      <path d="M49 446H555" />
      <use href="#star" transform="translate(96 123) scale(1.23)" />
      <use href="#star" transform="translate(532 212) scale(.8)" />
      <use href="#star" transform="translate(157 66) scale(.65)" />
      <path fill="#105548" d="M147 167H486V444H147z" />
      <path fill="#ffe8aa" d="M157 177H465V355H157z" />
      <path fill="#e9bb78" stroke="none" d="M159 191H463V249H159z" />
      <rect x="173" y="85" width="289" height="62" rx="11" fill="#103931" />
      <rect x="166" y="79" width="289" height="62" rx="11" fill="#ffca57" />
      <text
        x="310"
        y="118"
        textAnchor="middle"
        fontSize={tamil ? 22 : 27}
        fontWeight="850"
        letterSpacing={tamil ? 0 : 3}
        fill="#103931"
        stroke="none"
      >
        {tamil ? "டீ கடை" : "TEA SHOP"}
      </text>
      <path d="M197 229v47h60v-47M386 205v48" />
      <path fill="#ffb135" d="M364 268q22 -47 44 0Z" />
      <path d="M378 269q8 18 16 0" fill="white" />
      {Array.from({ length: 9 }, (_, i) => (
        <path
          key={i}
          fill={i % 2 ? "#fff9e7" : "#0fa875"}
          d={`M${144 + 37 * i} 138h37L${106 + 45 * (i + 1)} 196v11a22.5 22.5 0 0 1 -45 0v-11Z`}
        />
      ))}
      <path d="M106 196H511" />
      <path d="M230 350q4-56 51-57h39q51 0 54 57" fill="#fff" />
      <path d="M276 294l24 24 26-24 17 57h-85Z" fill="#0a8363" />
      <path fill="#cf7349" d="M281 274v22q15 24 35 0v-24Z" />
      <path
        fill="#ed9861"
        d="M267 241q31-35 62-1l-1 18q13-7 10 7-2 8-12 8-5 23-28 23-25 0-30-25-17-1-12-14 3-5 10 0Z"
      />
      <path
        fill="#103931"
        d="M265 259q-16-22 2-31 5-18 24-14 14-13 28 1 27-3 11 44l-12-22q-23 15-48 7Z"
      />
      <path d="M281 256v2m29-2v2m-15 0-3 7 5 1m-7 16q5 4 11 0" />
      <path
        fill="#103931"
        d="M278 277q3-10 18-6 14-4 18 6-13 1-18-2-5 3-18 2Z"
      />
      <rect x="144" y="352" width="342" height="91" rx="3" fill="#168562" />
      {[168, 202, 236, 270, 304, 338, 372, 406, 440, 474].map((x) => (
        <path key={x} d={`M${x} 363v75`} stroke="#10614c" />
      ))}
      <rect x="130" y="345" width="366" height="17" rx="6" fill="#ffc261" />
      <use href="#glass" transform="translate(278 313) scale(.8)" />
      <use href="#glass" transform="translate(310 313) scale(.8)" />
      <g transform="translate(372 276)">
        <rect x="0" y="13" width="68" height="56" rx="10" fill="#c6dad4" />
        <path d="M0 27h68M0 57h68m-58-28v25" stroke="#fff" />
        <rect x="-4" y="9" width="76" height="9" rx="4" fill="#779d94" />
        <path d="M25 9q8-17 18 0M65 30q33-12 28 7-2 12-25 15" />
      </g>
      <g transform="translate(510 410)">
        <use href="#leaf" transform="rotate(35) scale(.9)" />
        <use href="#leaf" transform="rotate(-24) scale(.8)" />
        <use href="#leaf" transform="rotate(6)" />
        <use href="#leaf" transform="rotate(67) scale(.6)" />
        <path fill="#fa945c" d="M-27-12h55l-9 48h-37Z" />
        <rect x="-32" y="-16" width="65" height="12" rx="4" fill="#ffb572" />
      </g>
      <g transform="translate(48 243) rotate(-8 90 97)">
        <path d="M134 32l80 164H79Z" fill="#16946e" />
        <rect x="10" y="9" width="155" height="200" rx="13" fill="#103931" />
        <rect width="155" height="200" rx="13" fill="#fffdf4" strokeWidth="4" />
        <text
          x="77"
          y="34"
          textAnchor="middle"
          fill="#103931"
          fontWeight="850"
          fontSize="22"
          stroke="none"
        >
          BillKart
        </text>
        <g transform="translate(28 49)" fill="#103931" stroke="none">
          {[
            [0, 0],
            [66, 0],
            [0, 66],
          ].map(([x, y]) => (
            <g key={x + "-" + y} transform={`translate(${x} ${y})`}>
              <path fillRule="evenodd" d="M0 0h33v33H0zM6 6v21h21V6Z" />
              <rect x="11" y="11" width="11" height="11" />
            </g>
          ))}
          <path d="M39 0h12v12H39zm15 9h6v21h-9v12H39V19h6v11h9zM0 39h17v6H8v9H0zm23 0h8v14h12v7H15v-9h8zm35 0h20v10H68v8H54v-8h4zm26 0h15v21h-8V47h-7zM39 67h12V54h9v23H46v10H39zm0 26h19V82h8v17H39zm28-29h12V54h6v17h-9v11h-9zm19 10h13v25H74V88h17v-6h-5z" />
        </g>
        <path fill="#ffca57" d="M0 160h155v27q0 13-13 13H13q-13 0-13-13Z" />
        <text
          x="77"
          y="186"
          textAnchor="middle"
          fill="#103931"
          stroke="none"
          fontSize={tamil ? 13 : 16}
          fontWeight="850"
        >
          {tamil ? "ஸ்கேன் செய்க" : "SCAN TO ORDER"}
        </text>
      </g>
      <path d="M22 257l-12-6m27-8-8-19m27 12 3-16" strokeWidth="5" />
    </svg>
  );
}
