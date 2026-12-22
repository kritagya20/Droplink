import { useEffect, useRef, useState } from "react";
import type { Scene } from "./scene";

const LEFT = { x: 118, y: 96 };
const RIGHT = { x: 282, y: 96 };
const sagOf: Record<Scene["string"], number> = { loose: 78, slack: 62, tight: 0, cut: 90 };

/** Two tin cans and a string: the picture of what Droplink does. The text beside it says the same. */
export function StringPhone({ scene }: { scene: Scene }) {
  const sag = useSpring(sagOf[scene.string]);
  const { parcel, checked } = scene;
  return (
    <svg className="phone" viewBox="20 40 360 170" aria-hidden="true">
      <path className="string" d={stringPath(scene.string, sag)} />
      <Can label="You" />
      <g transform="translate(400 0) scale(-1 1)" className={scene.other === "expected" ? "ghost" : undefined}>
        <Can label="Them" mirrored />
      </g>
      {checked !== null && <Mark checked={checked} />}
      {parcel !== null && <Parcel x={LEFT.x + 12 + (RIGHT.x - LEFT.x - 24) * parcel} />}
    </svg>
  );
}

function stringPath(kind: Scene["string"], sag: number): string {
  const { x, y } = LEFT;
  if (kind === "loose") return `M${x} ${y} C${x + 20} ${y + sag * 1.6} ${x + 70} ${y + sag * 1.5} ${x + 100} ${y + sag} s26 20 36 0`;
  if (kind === "cut") {
    return `M${x} ${y} q34 8 40 ${sag} m84 -6 q6 ${6 - sag} 40 ${6 - sag}`;
  }
  return `M${x} ${y} Q200 ${y + sag * 2} ${RIGHT.x} ${y}`;
}

/** One can on its side: open end outwards, string through the middle of its bottom. */
function Can({ label, mirrored = false }: { label: string; mirrored?: boolean }) {
  return (
    <g>
      <path className="tin" d="M36 58 H106 A12 38 0 0 1 106 134 H36 Z" />
      <path className="paper" d="M50 58 H94 A12 38 0 0 1 94 134 H50 A12 38 0 0 0 50 58 Z" />
      <path className="ridge" d="M100 58 A12 38 0 0 1 100 134" />
      <ellipse className="mouth" cx="36" cy="96" rx="12" ry="38" />
      <text className="canText" x="83" y="101" textAnchor="middle" transform={mirrored ? "translate(166 0) scale(-1 1)" : undefined}>
        {label}
      </text>
    </g>
  );
}

/** Sits in the middle of the string: a tick when the line is checked, a question mark when not. */
function Mark({ checked }: { checked: boolean }) {
  return (
    <g className={checked ? "mark checked" : "mark"} transform={`translate(200 ${LEFT.y})`}>
      <circle r="14" />
      <path d={checked ? "M-6 0 L-1.5 5 L6.5 -4.5" : "M-4 -3 A4 4 0 1 1 0 1.5 V3 M0 7 V7.5"} />
    </g>
  );
}

function Parcel({ x }: { x: number }) {
  return (
    <g className="parcel" transform={`translate(${x} ${LEFT.y})`}>
      <path className="hook" d="M0 -5 V14" />
      <path className="sheet" d="M-15 12 H7 L15 20 V52 H-15 Z" />
      <path className="lines" d="M-8 28 H8 M-8 36 H8 M-8 44 H2" />
    </g>
  );
}

/** Moves a number towards its target like a plucked string, or at once when motion is unwanted. */
function useSpring(target: number): number {
  const [value, setValue] = useState(target);
  const now = useRef({ value: target, speed: 0 });
  useEffect(() => {
    const spring = now.current;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      spring.value = target;
      setValue(target);
      return;
    }
    let frame = 0;
    const step = () => {
      spring.speed = (spring.speed + (target - spring.value) * 0.09) * 0.86;
      spring.value += spring.speed;
      const resting = Math.abs(spring.speed) < 0.05 && Math.abs(target - spring.value) < 0.05;
      if (resting) spring.value = target;
      setValue(spring.value);
      if (!resting) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return value;
}
