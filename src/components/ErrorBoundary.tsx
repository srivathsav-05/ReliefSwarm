import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  label: string;
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Unexpected rendering error',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[ErrorBoundary:${this.props.label}]`, error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="h-full w-full flex flex-col items-center justify-center bg-surface-panel border border-outline p-grid-3 text-center gap-2"
        >
          <div className="font-title text-title-sm text-danger">
            {this.props.label} encountered an error
          </div>
          <p className="font-mono text-mono-sm text-on-surface-muted max-w-md">
            {this.state.errorMessage}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, errorMessage: '' })}
            className="h-8 px-3 rounded bg-primary text-on-primary font-label text-label-sm"
          >
            Retry panel
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
