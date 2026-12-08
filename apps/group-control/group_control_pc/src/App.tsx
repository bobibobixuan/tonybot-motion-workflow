import { StudioShell } from "./components/StudioShell";
import { useControlStudio } from "./hooks/useControlStudio";

export function App() {
  const studio = useControlStudio();
  return <StudioShell studio={studio} />;
}
