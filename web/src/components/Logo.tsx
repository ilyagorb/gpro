import { useId } from "react";

/** The amber of the GPRo logo. */
export const LOGO_AMBER = "#f6a635";

/* Shapes of the GPRo logo, in its own units: the full logo spans x 370-1165,
   y 238-723. Letters with a counter (P, R, o) carry it as a second subpath,
   so they are filled with fill-rule evenodd. */

export const LETTERS = {
  G: "M428.00 709.23L405.50 708.96L394.75 698.25L384.00 687.53L384.00 653.50L384.00 619.47L394.77 608.73L405.53 598.00L481.77 598.00L558.00 598.00L558.00 610.00L558.00 622.00L487.01 622.00L416.03 622.00L412.54 625.75L409.05 629.50L409.03 654.55L409.00 679.61L412.30 682.80L415.60 686.00L473.80 686.00L532.00 686.00L532.00 675.50L532.00 665.00L501.00 665.00L470.00 665.00L470.00 653.49L470.00 641.98L513.75 642.24L557.50 642.50L557.76 675.75L558.03 709.00L525.26 709.09C507.24 709.13 483.05 709.25 471.50 709.34C459.95 709.43 440.38 709.38 428.00 709.23Z",
  P: "M591.75 709.43C591.34 709.01 591.00 683.77 591.00 653.33L591.00 598.00L666.27 598.00L741.53 598.00L752.27 608.77L763.00 619.53L763.00 633.03L763.00 646.53L751.73 657.77L740.47 669.00L678.23 669.00L616.00 669.00L616.00 689.00L616.00 709.00L608.64 709.00C604.59 709.00 599.30 709.27 596.89 709.60C594.48 709.92 592.16 709.85 591.75 709.43ZM733.70 641.80C736.66 638.94 737.00 638.03 737.00 632.99C737.00 628.12 736.62 627.01 734.16 624.65L731.31 621.92L679.41 621.93C650.86 621.93 624.91 621.95 621.75 621.97L616.00 622.00L616.00 633.50L616.00 645.00L673.20 645.00L730.40 645.00L733.70 641.80Z",
  R: "M805.25 709.22L795.00 708.93L795.00 653.47L795.00 598.00L873.27 598.00L951.53 598.00L962.27 608.77L973.00 619.53L972.93 633.52L972.85 647.50L961.36 658.36L949.88 669.22L941.19 668.94C922.45 668.31 921.48 666.44 951.41 688.75C965.98 699.61 977.92 708.76 977.95 709.07C977.98 709.39 967.54 709.44 954.75 709.20C932.90 708.77 931.34 708.62 928.87 706.62C927.42 705.46 917.24 696.53 906.24 686.80L886.23 669.10L862.87 669.00C850.02 668.94 835.35 668.92 830.27 668.95L821.04 669.00L820.77 689.16L820.50 709.33L818.00 709.41C816.62 709.46 810.89 709.37 805.25 709.22ZM944.25 641.55C948.17 636.64 948.10 629.77 944.08 625.36L941.23 622.22L893.86 621.95C867.81 621.80 840.76 621.75 833.75 621.84L821.00 622.00L821.00 633.50L821.00 645.00L881.25 645.00L941.50 645.00L944.25 641.55Z",
  o: "M1073.65 709.24L1033.81 708.98L1022.90 698.82L1012.00 688.66L1012.00 666.56L1012.00 644.47L1022.77 633.73L1033.53 623.00L1082.02 623.03L1130.50 623.07L1141.25 633.54L1152.00 644.01L1152.00 666.39L1152.00 688.78L1140.99 699.33L1129.97 709.89L1121.74 709.69C1117.21 709.59 1095.57 709.38 1073.65 709.24ZM1123.70 682.80L1127.00 679.61L1127.00 666.10L1127.00 652.60L1123.80 649.30L1120.61 646.00L1081.91 646.00L1043.21 646.00L1040.10 649.53L1037.00 653.07L1037.00 666.24L1037.00 679.40L1040.20 682.70L1043.39 686.00L1081.90 686.00L1120.40 686.00L1123.70 682.80Z",
} as const;

export type Letter = keyof typeof LETTERS;

/** The two radar waves under the cart, nearest the ground first. */
export const WAVES = [
  "M756.50 528.93C745.29 527.42 734.63 524.39 725.58 520.15C716.22 515.77 708.00 510.47 708.00 508.84C708.00 507.47 715.59 508.34 731.50 511.54C760.62 517.38 776.57 517.19 814.50 510.55C822.52 509.15 828.88 508.48 829.38 508.98C831.17 510.76 812.69 521.07 801.00 524.82C788.18 528.92 769.35 530.66 756.50 528.93Z",
  "M751.29 561.90C737.38 560.28 718.80 554.41 708.08 548.25C696.43 541.56 681.61 530.44 682.47 529.05C683.07 528.08 689.79 530.03 704.50 535.44C717.05 540.05 737.92 545.53 748.88 547.08C760.83 548.77 787.80 547.71 800.22 545.05C808.85 543.20 818.95 540.02 842.50 531.70C857.96 526.24 859.02 527.61 846.50 536.88C819.03 557.23 785.91 565.93 751.29 561.90Z",
] as const;

/** The ground line of the full logo, thinning to a point at both ends. */
export const GROUND = "M458 482 Q766 474 1074 482 Q766 492 458 482 Z";

/** Where the antenna sits: midway between the wheels, on the ground. */
export const ANTENNA = { x: 760, y: 482 };

const BODY = "M660 402L854 402L872 420L872 446L866 452L654 452L648 446L648 414Z";

/** Two drawings of the cart: `fine` for the full logo, `bold` (thicker
 *  handle, no hub dot) for small sizes. */
const CARTS = {
  fine: {
    cut: 34,
    bump: "M686 402L692 390L714 390L720 402Z",
    handle: "M-8 -7L132 -7L132 7L-8 7Z",
    grip: { x: 625.4, y: 288.2, r: 7, d: "M0 -7L30 -7L36 -3L36 3L30 7L0 7Z" },
    wheels: "M652 452a28 28 0 1 0 56 0a28 28 0 1 0 -56 0ZM667 452a13 13 0 1 0 26 0a13 13 0 1 0 -26 0ZM674.5 452a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0ZM812 452a28 28 0 1 0 56 0a28 28 0 1 0 -56 0ZM827 452a13 13 0 1 0 26 0a13 13 0 1 0 -26 0ZM834.5 452a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
  },
  bold: {
    cut: 37,
    bump: "M684 402L691 388L715 388L722 402Z",
    handle: "M-10 -10L128 -10L128 10L-10 10Z",
    grip: { x: 627.8, y: 291.5, r: 10, d: "M0 -10L28 -10L34 -4L34 4L28 10L0 10Z" },
    wheels: "M652 452a28 28 0 1 0 56 0a28 28 0 1 0 -56 0ZM668 452a12 12 0 1 0 24 0a12 12 0 1 0 -24 0ZM812 452a28 28 0 1 0 56 0a28 28 0 1 0 -56 0ZM828 452a12 12 0 1 0 24 0a12 12 0 1 0 -24 0Z",
  },
};

/** An id that is safe inside url(#...). */
export function useSvgId(name: string) {
  return `gpro-${name}-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

/** The GPR cart, filled with the current SVG fill. The body is cut back
 *  around the wheels with a mask, which moves with any parent transform. */
export function Cart({ bold = false }: { bold?: boolean }) {
  const s = bold ? CARTS.bold : CARTS.fine;
  const cut = useSvgId("cut");
  return (
    <>
      <mask id={cut} maskUnits="userSpaceOnUse" x="590" y="230" width="300" height="260">
        <rect x="590" y="230" width="300" height="260" fill="#fff" />
        <circle cx="680" cy="452" r={s.cut} fill="#000" />
        <circle cx="840" cy="452" r={s.cut} fill="#000" />
      </mask>
      <g mask={`url(#${cut})`}>
        <path d={BODY} />
        <path d={s.bump} />
        <path transform="translate(703 395) rotate(-126)" d={s.handle} />
        <path transform={`translate(${s.grip.x} ${s.grip.y}) rotate(-102)`} d={s.grip.d} />
        <circle cx={s.grip.x} cy={s.grip.y} r={s.grip.r} />
      </g>
      <path fillRule="evenodd" d={s.wheels} />
    </>
  );
}

/** The cart on its ground bar: the favicon without the tile. */
function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="606 250 288 250" className={className} fill={LOGO_AMBER} aria-hidden>
      <Cart bold />
      <path d="M618 482H888V494H618Z" />
    </svg>
  );
}

/** The letters GPRo from the logo, in the current text colour. */
function Wordmark({ className }: { className?: string }) {
  return (
    <svg viewBox="384 597 768 113" className={className} fill="currentColor" aria-hidden>
      {Object.values(LETTERS).map((d) => <path key={d} fillRule="evenodd" d={d} />)}
    </svg>
  );
}

/** Mark and wordmark side by side, for page headers. */
export default function Logo() {
  return (
    <span className="flex items-center gap-2" role="img" aria-label="GPRo">
      <LogoMark className="h-[1.55rem] w-auto" />
      <Wordmark className="h-[0.7rem] w-auto" />
    </span>
  );
}
