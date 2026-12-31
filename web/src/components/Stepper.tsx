import type { ReactNode } from "react";

export function Stepper({
  steps,
  current,
  children,
}: {
  steps: string[];
  current: number;
  children: ReactNode;
}) {
  return (
    <div className="stack">
      <ol className="stepper">
        {steps.map((step, index) => {
          const numbered = /^\d+\./.test(step) ? step : `${index + 1}. ${step}`;
          return (
            <li
              key={step}
              className={index === current ? "current" : index < current ? "done" : ""}
              aria-current={index === current ? "step" : undefined}
            >
              {index < current ? <span className="visually-hidden">Completed: </span> : null}
              {index < current ? "✓ " : ""}
              {numbered}
            </li>
          );
        })}
      </ol>
      {children}
    </div>
  );
}
