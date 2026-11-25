import { GraduationCap } from "lucide-react";
import { useState } from "react";
import { navigate } from "../lib/router";
import PulseScene from "./learn/PulseScene";

const randomDepth = () => 0.7 + 1.5 * Math.random();

/** The way into the crash course: send a pulse at a hidden pipe and get an echo time back. */
export default function LearnCard() {
  const [depth, setDepth] = useState(randomDepth);
  const [fire, setFire] = useState(0);
  const [echo, setEcho] = useState<number | null>(null);
  return (
    <div className="panel p-5 transition-colors hover:border-accent-lo">
      <div className="label mb-2">Learn</div>
      <PulseScene className="h-36" depth={depth} v={0.1} maxDepth={2.6} trace={false} hidden fire={fire}
        onEcho={setEcho}
        onPress={() => { setDepth(randomDepth()); setEcho(null); setFire((n) => n + 1); }} />
      <p className="mt-3 text-sm text-muted">
        {echo === null
          ? "Something is buried here. Click the ground to send a pulse."
          : `The echo came back after ${echo.toFixed(0)} ns. How deep is the pipe?`}
      </p>
      <button className={`btn mt-3 w-full ${echo === null ? "" : "btn-primary"}`} onClick={() => navigate("/learn")}>
        <GraduationCap size={16} /> GPR crash course
      </button>
    </div>
  );
}
