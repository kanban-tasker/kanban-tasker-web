import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Alert, Button, Stack } from '@mui/material';

type BoardErrorBoundaryProps = {
  children: ReactNode;
  resetKey: string | number;
};

type BoardErrorBoundaryState = {
  error: string;
};

export class BoardErrorBoundary extends Component<BoardErrorBoundaryProps, BoardErrorBoundaryState> {
  state: BoardErrorBoundaryState = { error: '' };

  static getDerivedStateFromError(error: Error): BoardErrorBoundaryState {
    return { error: error.message || 'The board could not be rendered.' };
  }

  componentDidUpdate(previousProps: BoardErrorBoundaryProps) {
    if (previousProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: '' });
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Kanban board render failed.', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <Stack className="board-fallback" spacing={2}>
          <Alert
            action={
              <Button color="inherit" onClick={() => this.setState({ error: '' })} size="small">
                Reload board
              </Button>
            }
            severity="error"
          >
            The board view had trouble rendering. Reload the board to try again.
          </Alert>
        </Stack>
      );
    }

    return this.props.children;
  }
}
