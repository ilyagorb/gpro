import { ArrowLeft, Play, Shovel } from "lucide-react";
import { ReactNode, useEffect, useState } from "react";
import CheatSheet from "../components/learn/CheatSheet";
import FitDemo from "../components/learn/FitDemo";
import ObjectsDemo, { RealSteel } from "../components/learn/ObjectsDemo";
import PulseScene from "../components/learn/PulseScene";
import { C, DATA_CREDIT } from "../components/learn/radar";
import SettingsDemo from "../components/learn/SettingsDemo";
import SurveyDemo from "../components/learn/SurveyDemo";
import Logo from "../components/Logo";
import { navigate } from "../lib/router";

const CHAPTERS = ["An echo", "Time is not depth", "A survey", "Field settings", "Measure the velocity", "Material and size", "Cheat sheet"];

const MATERIALS = [
  { name: "Dry sand", er: 4, wet: 0 },
  { name: "Damp soil", er: 9, wet: 0.5 },
  { name: "Wet sand", er: 25, wet: 1 },
];

function Chapter({ n, children }: { n: number; children: ReactNode }) {
  return (
    <section id={`chapter-${n}`} className="scroll-mt-6">
      <div className="mb-3 flex items-baseline gap-3">
        <span className="font-mono text-sm text-accent">{n}</span>
        <h2 className="text-2xl font-light tracking-tight text-ink">{CHAPTERS[n - 1]}</h2>
      </div>
      {children}
    </section>
  );
}

const Text = ({ children }: { children: ReactNode }) => <p className="mb-3 max-w-2xl leading-relaxed text-soft">{children}</p>;
const Demo = ({ children }: { children: ReactNode }) => <div className="panel my-5 p-4 sm:p-5">{children}</div>;
const Term = ({ children }: { children: ReactNode }) => <span className="text-ink">{children}</span>;

function Value({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="label">{label}</div>
      <div className="font-mono text-sm text-ink">{children}</div>
    </div>
  );
}

/** Chapter 1: drag the pipe, send a pulse, read the two-way time. */
function EchoDemo() {
  const [depth, setDepth] = useState(1.2);
  const [fire, setFire] = useState(0);
  const twtt = (2 * depth) / 0.1;
  return (
    <Demo>
      <PulseScene className="h-72" depth={depth} v={0.1} fire={fire}
        onDepth={setDepth} onDepthEnd={() => setFire((n) => n + 1)} />
      <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3">
        <button className="btn btn-primary" onClick={() => setFire((n) => n + 1)}><Play size={16} /> Send a pulse</button>
        <Value label="TWTT">{twtt.toFixed(1)} ns</Value>
        <span className="ml-auto text-sm text-muted">Drag the pipe up or down to change its depth.</span>
      </div>
    </Demo>
  );
}

/** Chapter 2: the same pipe in ground of different velocity. */
function VelocityDemo() {
  const [m, setM] = useState(MATERIALS[1]);
  const [fire, setFire] = useState(0);
  const v = C / Math.sqrt(m.er);
  return (
    <Demo>
      <div className="mb-4 flex flex-wrap gap-2">
        {MATERIALS.map((x) => (
          <button key={x.name} className={`btn ${x === m ? "border-accent text-accent-hi" : ""}`} aria-pressed={x === m}
            onClick={() => { setM(x); setFire((n) => n + 1); }}>
            {x.name}
          </button>
        ))}
      </div>
      <PulseScene className="h-72" depth={1} v={v} wet={m.wet} fire={fire} />
      <div className="mt-4 flex flex-wrap gap-x-6 gap-y-3">
        <Value label="Permittivity">{m.er}</Value>
        <Value label="Velocity">{v.toFixed(3)} m/ns</Value>
        <Value label="Depth of an echo at 20 ns">{(v * 10).toFixed(2)} m</Value>
      </div>
    </Demo>
  );
}

/** The GPR crash course: seven short chapters with interactive demos. */
export default function LearnPage() {
  useEffect(() => { window.scrollTo(0, 0); }, []);
  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-4xl items-center gap-3 px-4 py-4 sm:px-8">
        <button className="icon-btn" title="Back to the projects" aria-label="Back to the projects" onClick={() => navigate("/")}>
          <ArrowLeft size={18} />
        </button>
        <a href="#/" className="text-ink transition-colors hover:text-accent" title="All projects"><Logo /></a>
        <span className="text-base text-muted">Crash course</span>
      </header>

      <main className="mx-auto max-w-4xl px-4 pb-20 sm:px-8">
        <h1 className="mt-6 text-4xl leading-tight font-light tracking-tight text-ink">How ground penetrating radar works</h1>
        <p className="mt-3 max-w-2xl text-muted">Six short parts with something to try in each, and a cheat sheet at the end. It takes about fifteen minutes.</p>
        <nav className="mt-6 mb-12 flex flex-wrap gap-2">
          {CHAPTERS.map((title, i) => (
            <button key={title} className="btn"
              onClick={() => document.getElementById(`chapter-${i + 1}`)?.scrollIntoView({ behavior: "smooth" })}>
              <span className="font-mono text-accent">{i + 1}</span> {title}
            </button>
          ))}
        </nav>

        <div className="space-y-16">
          <Chapter n={1}>
            <Text>
              Ground penetrating radar, or GPR, shows what is buried without digging. Its antenna sits on a small cart
              that is pushed over the ground. The antenna sends a short radio pulse into the ground. Wherever the
              ground changes, for example at a pipe, a stone or a different kind of soil, part of the pulse bounces
              back to the antenna. That returning part is called an echo.
            </Text>
            <Text>
              The radar measures how long the echo takes to go down and come back up. This is called the two-way
              travel time, or TWTT. It is very short, so it is measured in nanoseconds (ns), billionths of a second.
              Send a pulse and watch.
            </Text>
            <EchoDemo />
            <Text>
              On the right is what the radar records for one pulse, called a trace. It shows the signal at the
              antenna, with time running downwards. The first wiggle at the top comes from the pulse leaving the
              antenna and entering the ground. That moment is where the time starts. The second wiggle is the echo
              from the pipe, and its time is the TWTT.
            </Text>
          </Chapter>

          <Chapter n={2}>
            <Text>
              The radar measures a time, but you want to know a depth. To turn one into the other you need to know how
              fast the pulse travels in the ground. This speed is called the velocity, and it is given in metres per
              nanosecond (m/ns). It depends mostly on how much water is in the ground: the wetter the ground, the
              slower the pulse.
            </Text>
            <Text>
              How much a material slows the pulse is given by a number called its permittivity. Air has a
              permittivity of 1, dry sand about 4, and water about 80, so wet ground has a high permittivity. The
              velocity is 0.3 m/ns, the speed of light in air, divided by the square root of the permittivity. For dry
              sand that is 0.3 ÷ √4 = 0.15 m/ns. Click a soil to send a pulse through it.
            </Text>
            <VelocityDemo />
            <Text>
              The pulse goes down and back up, so the depth is half the distance it travels: depth = velocity × TWTT
              ÷ 2. In dry sand an echo at 20 ns is 0.15 × 20 ÷ 2 = 1.5 m deep. In wet sand, with a permittivity of
              about 25 and a velocity of 0.06 m/ns, the same 20 ns is only 0.6 m deep. So a depth is only as good as
              the velocity you use. If the velocity is 10 % too high, every depth comes out 10 % too deep.
            </Text>
          </Chapter>

          <Chapter n={3}>
            <Text>
              For a survey, the cart is pushed along a straight line. Every few centimetres the antenna sends a pulse
              and records a trace. Put all the traces next to each other and you get a radargram: distance along the
              line runs from left to right, and time runs downwards.
            </Text>
            <Text>
              In a radargram each trace is drawn as a column of grey instead of as a line. The peaks of the wave are
              white, the troughs are black, and where there is no signal it is mid grey. An echo is a short wave with
              a few peaks and troughs, so it shows up as a few white and black stripes, one under the other. These
              stripes are called bands.
            </Text>
            <Demo><SurveyDemo /></Demo>
            <Text>
              The pulse does not only go straight down. It spreads out like a ripple, strongest straight down and
              weaker to the sides. So the radar also picks up a pipe that is not right under the cart. Follow the dot
              from the cart to the pipe and back: the time on the line is how long that trip takes.
            </Text>
            <Text>
              That time is all the radar records. It does not know which direction the echo came from, so it plots the
              echo straight below the cart, as deep as the pipe is far away. Watch the line swing down to show this.
            </Text>
            <Text>
              As the cart moves towards the pipe, the distance to it gets shorter, and after the cart has passed it
              gets longer again. So the plotted points form an arch, called a hyperbola. The top of the arch is where
              the cart was right above the pipe. The pipe is under the top of the hyperbola, and the TWTT at the top
              gives the depth of the top of the pipe. Stones make small hyperbolas in the same way. A soil layer lies
              under the whole line, so it shows up as a line across the radargram.
            </Text>
          </Chapter>

          <Chapter n={4}>
            <Text>
              GPR antennas are named after their frequency, for example 500 MHz: the pulse swings about 500 million
              times a second. A higher frequency gives a shorter pulse. That shows smaller things, and things closer
              together, but does not reach as deep. Besides the antenna, three settings are chosen before the survey,
              and they cannot be changed afterwards:
            </Text>
            <ul className="mb-3 ml-5 max-w-2xl list-disc space-y-1.5 leading-relaxed text-soft">
              <li>
                <Term>Time window</Term>: how long the radar keeps recording after each pulse. Echoes that come back
                later are not recorded, so the window decides how deep you can see.
              </li>
              <li>
                <Term>Samples per trace</Term>: the radar does not record the signal all the time, but measures it at
                regular moments in the window, called samples. The time between two samples is the sampling interval.
                With too few samples the wiggles of an echo fall between them, and the echo turns into coarse blocks. A
                common rule is about six samples per swing of the pulse. For a 500 MHz antenna that is one sample at
                least every 0.33 ns.
              </li>
              <li>
                <Term>Trace spacing</Term>: the distance along the line between two traces. If it is too wide, a
                hyperbola is only a few traces wide, and small things can be missed.
              </li>
            </ul>
            <Text>The demo starts with fine settings. Make them coarser and see what you lose.</Text>
            <Demo><SettingsDemo /></Demo>
            <Text>
              To choose the window, work out the TWTT of the deepest thing you are looking for, as in part 2, and add
              about 30 %.
            </Text>
          </Chapter>

          <Chapter n={5}>
            <Text>
              You can measure the velocity from the radargram itself, using a hyperbola. When the cart moves away from
              a pipe, the extra distance takes less time in fast ground than in slow ground. So in fast ground the
              hyperbola is wide and flat, and in slow ground it is narrow and steep. Each velocity gives its own shape.
              Find the shape that matches, and you have the velocity, and from it the depth.
            </Text>
            <Text>
              Click the top of a hyperbola. A dashed curve appears: the hyperbola a pipe at that spot would make at the
              velocity on the slider. Move the slider until the curve lies on the hyperbola, and read the depth. You
              can drag the dot to move the curve. Check shows the curve that fits best. These are real radargrams, and
              some of the pipes in them were dug up to check their depth.
            </Text>
            <Demo><FitDemo /></Demo>
          </Chapter>

          <Chapter n={6}>
            <Text>
              A hyperbola shows that something is there, but not what it is. The echo itself gives some clues. First,
              its strength: the more the pulse speed changes between the soil and the object, the stronger the echo.
              Metal stops the pulse completely, so it gives the strongest echo.
            </Text>
            <Text>
              Second, the order of its bands. Every echo is a copy of the pulse, so it has the same bands, for example
              white, black, white. But an echo can also come back flipped: black, white, black. It is flipped when the
              pulse speeds up going into the object, and not flipped when it slows down. To tell which, compare with
              the ground surface, the band at the top of the radargram. There the pulse goes from air into the ground
              and slows down. In the radargrams on this page the surface is white, black, white.
            </Text>
            <ul className="mb-3 ml-5 max-w-2xl list-disc space-y-1 leading-relaxed text-soft">
              <li><Term>Same order as the surface:</Term> the pulse slowed down, as in water or wet soil, or it hit metal.</li>
              <li><Term>Flipped:</Term> the pulse sped up, as in air (an empty pipe or a hole) or drier soil.</li>
            </ul>
            <Text>Try the three kinds of pipe below and compare their bands with the surface.</Text>
            <Demo><ObjectsDemo /></Demo>
            <ul className="mb-3 ml-5 max-w-2xl list-disc space-y-1.5 leading-relaxed text-soft">
              <li>
                <Term>Metal</Term> sends the whole pulse back. The echo is strong, and weaker copies of it often follow
                right below. Nothing gets through, so the bottom of the pipe does not show.
              </li>
              <li>
                <Term>Plastic</Term> lets most of the pulse through. The echo is weaker, and a second echo can come from
                the bottom of the pipe. An empty pipe gives flipped bands, a pipe full of water does not.
              </li>
              <li>
                <Term>Size</Term> shows in the shape. A cable or a thin pipe gives a narrow hyperbola, and a large pipe
                gives one with a flatter top.
              </li>
            </ul>
            <Text>Here is a real steel pipe.</Text>
            <Demo><RealSteel /></Demo>
            <Text>Stones, roots and old foundations also make hyperbolas, so not every hyperbola is a pipe.</Text>
          </Chapter>

          <Chapter n={7}>
            <Text>
              These are the things you will see most often on a radargram. Try to work out what each one is before you
              tick Show what is buried.
            </Text>
            <Demo><CheatSheet /></Demo>
            <Text>
              Real radargrams are messier than these examples, and the patterns overlap. Some radars and programs also
              draw the bands the other way round, with black where these show white. So always compare with the
              surface of the same radargram instead of remembering a colour.
            </Text>
          </Chapter>
        </div>

        <div className="mt-16 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-6">
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" onClick={() => navigate("/")}>
              <ArrowLeft size={16} /> Back to the projects
            </button>
            <button className="btn" onClick={() => navigate("/sandbox")}>
              <Shovel size={16} /> Try the sandbox
            </button>
          </div>
          <p className="text-xs text-faint">
            Real radargrams: <a className="underline hover:text-accent" href={DATA_CREDIT.url} target="_blank" rel="noreferrer">{DATA_CREDIT.text}</a>.
          </p>
        </div>
      </main>
    </div>
  );
}
