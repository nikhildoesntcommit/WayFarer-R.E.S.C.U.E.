import { Component, type ErrorInfo, type ReactNode } from 'react';
import { logEvent } from '../diagnostics/log';

interface Props { children: ReactNode; /** changes when the user navigates: a fresh screen gets a fresh chance */ resetKey?: string }
interface State { error: Error | null }

/**
 * Catches an error thrown while a screen is rendering (PLAT-02). Without it React unmounts everything and the user is
 * left with a blank page. The plan is saved to the device on every edit, so the message can truthfully say that the work
 * is safe, and offers the ways on: try the screen again, or go back to the start.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logEvent('render', error.message, `${error.stack ?? ''}\n${info.componentStack ?? ''}`);
  }

  componentDidUpdate(prev: Props): void {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const home = `${import.meta.env.BASE_URL.replace(/\/+$/, '')}/`;
    return (
      <div className="screen">
        <main className="page" role="alert" data-testid="error-boundary">
          <h1>This screen ran into a problem</h1>
          <p>Your plan is saved on this device and has not been lost. You can try this screen again, or go back to the start and open it from there.</p>
          <p className="muted" style={{ wordBreak: 'break-word' }}>What went wrong: {error.message || 'an unexpected error'}</p>
          <p>
            <button className="btn primary" data-testid="error-retry" onClick={() => this.setState({ error: null })}>Try again</button>{' '}
            <a className="btn" href={home} data-testid="error-home">Back to the start</a>{' '}
            <a className="btn" href={`${home}diagnostics`}>See the details</a>
          </p>
        </main>
      </div>
    );
  }
}
