import { Component, type ErrorInfo, type ReactNode } from 'react';

/** Contains a failure to one panel so a bug in one part of the interface cannot blank the app. */
export class ErrorBoundary extends Component<{ name: string; children: ReactNode; silent?: boolean }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error(`[ui] ${this.props.name} crashed`, error, info.componentStack); }
  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.silent) return null;
    return (
      <div className="boundary-error" role="alert">
        <strong>{this.props.name} failed to render.</strong> The simulation is still running.
        <code>{this.state.error.message}</code>
        <button type="button" className="btn sm" style={{ marginTop: 8 }} onClick={() => this.setState({ error: null })}>Retry</button>
      </div>
    );
  }
}
