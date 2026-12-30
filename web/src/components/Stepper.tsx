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
      <ol>
        {steps.map((step, index) => (
          <li key={step} aria-current={index === current ? "step" : undefined}>
            {step}
          </li>
        ))}
      </ol>
      {children}
    </div>
  );
}
