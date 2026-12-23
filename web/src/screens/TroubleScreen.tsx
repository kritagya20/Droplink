import { useEffect, useState } from "react";
import { Outside } from "./Footer";
import { links } from "./links";
import { troubleText, type Check } from "./trouble";
import { View } from "./View";

const CHECK_EVERY_MS = 30_000;
/** Ten minutes; a forgotten tab must not knock on the server forever. */
const MAX_CHECKS = 20;

interface Props {
  reason: string;
  checkServer: () => Promise<boolean>;
  onRetry: () => void;
  onHome: () => void;
}

/** Shown when Droplink itself does not work: what is wrong, what it means, and what to do. */
export function TroubleScreen({ reason, checkServer, onRetry, onHome }: Props) {
  const online = useOnline();
  const check = useServerCheck(reason === "unreachable" && online, checkServer);
  const { title, text, next } = troubleText(reason, online, check);
  return (
    <View name="trouble" title={title}>
      <p className="lead" role="alert" data-testid="trouble__reason_text">
        {text}
      </p>
      <p data-testid="trouble__next_text">{next}</p>
      <button type="button" className="main" data-testid="trouble__retry_btn" disabled={!online} onClick={onRetry}>
        {check === "back" ? "Carry on" : "Try again"}
      </button>
      <button type="button" data-testid="trouble__home_btn" onClick={onHome}>
        Back to the start
      </button>
      <p className="quiet" data-testid="trouble__files_text">
        Your files are still on your device. Droplink never keeps a copy.
      </p>
      <p className="quiet">
        Does this keep happening?{" "}
        <Outside href={links.problems} testId="trouble__problems_link">
          Tell us about it
        </Outside>
      </p>
    </View>
  );
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

/** Asks the server now and then whether it works again, while somebody is looking. */
function useServerCheck(active: boolean, checkServer: () => Promise<boolean>): Check {
  const [check, setCheck] = useState<Check>("checking");
  useEffect(() => {
    if (!active) return;
    setCheck("checking");
    let left = MAX_CHECKS;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      if (document.visibilityState === "visible") {
        left--;
        const works = await checkServer();
        if (stopped) return;
        if (works) return setCheck("back");
        if (left === 0) return setCheck("gaveUp");
      }
      timer = setTimeout(() => void ask(), CHECK_EVERY_MS);
    };
    timer = setTimeout(() => void ask(), CHECK_EVERY_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [active, checkServer]);
  return check;
}
