import ConvertPage from "./pages/ConvertPage";
import Home from "./pages/Home";
import LearnPage from "./pages/LearnPage";
import ProjectLayout from "./pages/ProjectLayout";
import SandboxPage from "./pages/SandboxPage";
import { useRoute } from "./lib/router";

/** #/convert is the file converter, #/learn the crash course, #/sandbox the made-up survey, #/ is the home page, #/p/<project id>/<stage> a project. */
export function App() {
  const route = useRoute();
  if (route[0] === "p" && route[1]) return <ProjectLayout key={route[1]} projectId={route[1]} stage={route[2] ?? "setup"} />;
  if (route[0] === "convert") return <ConvertPage />;
  if (route[0] === "learn") return <LearnPage />;
  if (route[0] === "sandbox") return <SandboxPage />;
  return <Home />;
}
