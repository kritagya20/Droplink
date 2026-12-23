import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Scene } from "./scene";

const HEIGHT = 170;
const MIDDLE = 58;
/** Where the string leaves a can, counted from its edge of the picture. */
const CAN = 100;
const sagOf: Record<Scene["string"], number> = { loose: 78, slack: 48, tight: 0, cut: 74 };

/** Two tin cans and a string: the picture of what Droplink does. The text beside it says the same. */
export function StringPhone({ scene }: { scene: Scene }) {
  const [sag, pluck] = useSpring(sagOf[scene.string]);
  const [picture, width] = useWidth();
  const { parcel, checked } = scene;
  const right = width - CAN;
  return (
    <svg
      ref={picture}
      className="phone"
      viewBox={`0 0 ${width} ${HEIGHT}`}
      aria-hidden="true"
      data-testid="header__phone_image"
      onPointerDown={pluck}
    >
      <path className="string" d={stringPath(scene.string, sag, right)} />
      <Can label="You" />
      <g transform={`translate(${width} 0) scale(-1 1)`} className={scene.other === "expected" ? "ghost" : undefined}>
        <Can label="Them" mirrored />
      </g>
      {checked !== null && <Mark checked={checked} x={width / 2} />}
      {parcel !== null && <Parcel x={CAN + 14 + (right - CAN - 28) * parcel} />}
    </svg>
  );
}

function stringPath(kind: Scene["string"], sag: number, right: number): string {
  const y = MIDDLE;
  const span = right - CAN;
  if (kind === "loose") {
    const end = CAN + span * 0.62;
    return `M${CAN} ${y} C${CAN + 22} ${y + sag * 1.5} ${CAN + span * 0.35} ${y + sag * 1.4} ${end} ${y + sag * 1.15} c40 -4 58 -34 34 -36 s-30 32 22 35`;
  }
  if (kind === "cut") return `M${CAN} ${y} q34 8 40 ${sag} M${right} ${y} q-34 8 -40 ${sag}`;
  return `M${CAN} ${y} Q${(CAN + right) / 2} ${y + sag * 2} ${right} ${y}`;
}

/** One can on its side: open end outwards, string through the middle of its bottom. */
function Can({ label, mirrored = false }: { label: string; mirrored?: boolean }) {
  return (
    <g className={mirrored ? "can them" : "can you"}>
      <path className="tin" d="M18 20 H88 A12 38 0 0 1 88 96 H18 Z" />
      <path className="paper" d="M32 20 H76 A12 38 0 0 1 76 96 H32 A12 38 0 0 0 32 20 Z" />
      <path className="ridge" d="M82 20 A12 38 0 0 1 82 96" />
      <ellipse className="mouth" cx="18" cy="58" rx="12" ry="38" />
      <text className="canText" x="66" y="63" textAnchor="middle" transform={mirrored ? "translate(132 0) scale(-1 1)" : undefined}>
        {label}
      </text>
    </g>
  );
}

/** Sits in the middle of the string: a tick when the line is checked, a question mark when not. */
function Mark({ checked, x }: { checked: boolean; x: number }) {
  return (
    <g className={checked ? "mark checked" : "mark"} transform={`translate(${x} ${MIDDLE})`}>
      <circle r="14" />
      <path d={checked ? "M-6 0 L-1.5 5 L6.5 -4.5" : "M-4 -3 A4 4 0 1 1 0 1.5 V3 M0 7 V7.5"} />
    </g>
  );
}

function Parcel({ x }: { x: number }) {
  return (
    <g className="parcel" transform={`translate(${x} ${MIDDLE})`}>
      <path className="hook" d="M0 -5 V14" />
      <path className="sheet" d="M-15 12 H7 L15 20 V52 H-15 Z" />
      <path className="lines" d="M-8 28 H8 M-8 36 H8 M-8 44 H2" />
    </g>
  );
}

/** Measures the picture, so a wide screen gets a longer string instead of bigger cans. */
function useWidth() {
  const picture = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(360);
  useLayoutEffect(() => {
    if (picture.current === null) return;
    const measure = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setWidth(Math.max(330, Math.round(entry.contentRect.width / 1.2)));
    });
    measure.observe(picture.current);
    return () => measure.disconnect();
  }, []);
  return [picture, width] as const;
}

/** Moves a number towards its target like a string, or at once when motion is unwanted. */
function useSpring(target: number) {
  const [value, setValue] = useState(target);
  const now = useRef({ value: target, speed: 0, target, frame: 0 });

  const run = () => {
    const spring = now.current;
    cancelAnimationFrame(spring.frame);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      spring.value = spring.target;
      setValue(spring.target);
      return;
    }
    const step = () => {
      spring.speed = (spring.speed + (spring.target - spring.value) * 0.09) * 0.86;
      spring.value += spring.speed;
      const resting = Math.abs(spring.speed) < 0.05 && Math.abs(spring.target - spring.value) < 0.05;
      if (resting) spring.value = spring.target;
      setValue(spring.value);
      if (!resting) spring.frame = requestAnimationFrame(step);
    };
    spring.frame = requestAnimationFrame(step);
  };

  useEffect(() => {
    const spring = now.current;
    spring.target = target;
    if (spring.value !== target) run();
    return () => cancelAnimationFrame(spring.frame);
  }, [target]);

  /** Touching the string makes it wobble. */
  const pluck = () => {
    now.current.speed += 9;
    run();
  };
  return [value, pluck] as const;
}
