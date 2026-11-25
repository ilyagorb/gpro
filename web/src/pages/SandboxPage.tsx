import { ArrowLeft, GraduationCap } from "lucide-react";
import { useEffect } from "react";
import Sandbox from "../components/learn/Sandbox";
import Logo from "../components/Logo";
import { navigate } from "../lib/router";

const TRY = [
  "Click a pipe and turn it with the Angle to the line slider, or drag its round handle in the top view. At a slant its hyperbola gets wider, as if the ground were faster.",
  "Switch the ground to wet clay. Deep echoes fade out. Then switch the antenna between 250 and 1000 MHz: the 250 MHz antenna sees deeper.",
  "Put two small pipes close together and change the antenna. At 250 MHz they merge into one echo.",
  "Add a slab, make it a metal plate and drag it until it says Top at 0.30 m. Its echo repeats further down the radargram.",
  "Shorten the time window until the deepest pipe is no longer recorded.",
  "Press Random, work out what is buried from the radargram, then show the ground to check.",
];

/** The sandbox: bury objects in made-up ground and see the radargram they give. */
export default function SandboxPage() {
  useEffect(() => { window.scrollTo(0, 0); }, []);
  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-4 sm:px-8">
        <button className="icon-btn" title="Back to the projects" aria-label="Back to the projects" onClick={() => navigate("/")}>
          <ArrowLeft size={18} />
        </button>
        <a href="#/" className="text-ink transition-colors hover:text-accent" title="All projects"><Logo /></a>
        <span className="text-base text-muted">Sandbox</span>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-20 sm:px-8">
        <h1 className="mt-4 text-3xl leading-tight font-light tracking-tight text-ink sm:text-4xl">Bury something and survey it</h1>
        <p className="mt-2 mb-6 max-w-2xl text-muted">
          Add pipes, slabs and soil layers to the ground. The radargram shows what a cart pushed along the line would record.
        </p>

        <Sandbox />

        <section className="mt-10 max-w-3xl">
          <div className="label mb-3">Things to try</div>
          <ul className="ml-5 list-disc space-y-1.5 leading-relaxed text-soft">
            {TRY.map((t) => <li key={t}>{t}</li>)}
          </ul>
        </section>

        <div className="mt-12 flex flex-wrap gap-2 border-t border-line pt-6">
          <button className="btn btn-primary" onClick={() => navigate("/")}>
            <ArrowLeft size={16} /> Back to the projects
          </button>
          <button className="btn" onClick={() => navigate("/learn")}>
            <GraduationCap size={16} /> GPR crash course
          </button>
        </div>
      </main>
    </div>
  );
}
