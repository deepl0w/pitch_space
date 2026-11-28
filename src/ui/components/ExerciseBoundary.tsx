import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * Bounds one exercise's failure (ADR 0015), inside the chrome so the heading
 * and type selector survive. Shows the seed and logs the error, since
 * generation is reproducible from the seed (ADR 0002) and a contained crash
 * is otherwise easy to miss.
 */
interface Props {
  /** The seed of the exercise on screen; absent if the failure came before generation. */
  seed?: number;
  /** The item the schedule aimed this question at; part of the input, so part of the report. */
  wished?: string;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class ExerciseBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // One line with the seed, so a report can be copied from the console.
    console.error(
      `Exercise failed${this.props.seed === undefined ? '' : ` (${this.report()})`}:`,
      error,
      info.componentStack,
    );
  }

  private report(): string {
    const { seed, wished } = this.props;
    return wished === undefined ? `seed ${seed}` : `seed ${seed}, aimed at ${wished}`;
  }

  render() {
    const { error } = this.state;
    if (error === null) return this.props.children;

    return (
      <section className="failure" role="alert">
        <h2>This exercise could not be shown</h2>
        <p>
          Something went wrong putting the question together, so it has been
          stopped rather than left half-drawn. The rest of the app still works —
          start the next one, or pick a different exercise above.
        </p>
        {this.props.seed !== undefined && (
          <p className="secondary">
            Worth reporting, with this: {this.report()}.
          </p>
        )}
        <p className="secondary">{error.message}</p>
      </section>
    );
  }
}
