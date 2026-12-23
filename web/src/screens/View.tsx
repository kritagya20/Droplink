import { useEffect, useRef, type ReactNode } from "react";

interface Props {
  /** The screen's name; its test IDs start with it. */
  name: string;
  title: string;
  children: ReactNode;
}

/** One step on screen. Its heading takes focus, so screen readers say that the step changed. */
export function View({ name, title, children }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // On the first page load nothing had focus, and the browser starts at the top by itself.
    if (document.body.dataset["started"] !== undefined) heading.current?.focus();
    document.body.dataset["started"] = "";
  }, [title]);
  return (
    <section className="view" data-testid={`${name}__container_section`}>
      <h1 ref={heading} tabIndex={-1} data-testid={`${name}__title_heading`}>
        {title}
      </h1>
      {children}
    </section>
  );
}
