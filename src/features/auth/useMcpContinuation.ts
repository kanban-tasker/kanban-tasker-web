import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { captureMcpContinuation, clearMcpContinuation, expireMcpContinuation } from './mcpContinuation';

export function useMcpContinuation() {
  const navigate = useNavigate();
  const [state, setState] = useState(() => {
    try {
      return captureMcpContinuation(window.location, window.sessionStorage);
    } catch {
      return { active: window.location.pathname === '/mcp/connect', request: null };
    }
  });

  useEffect(() => {
    if (state.active && window.location.pathname === '/mcp/connect' && (window.location.search || window.location.hash)) {
      navigate('/mcp/connect', { replace: true });
    }
  }, [navigate, state.active]);

  useEffect(() => {
    if (!state.request) return;

    const timer = window.setTimeout(() => {
      try {
        expireMcpContinuation(window.sessionStorage);
      } catch {
        // The server independently expires the request.
      }
      setState({ active: true, request: null });
    }, Math.max(0, state.request.expiresAt - Date.now()));

    return () => window.clearTimeout(timer);
  }, [state.request]);

  const clear = () => {
    try {
      clearMcpContinuation(window.sessionStorage);
    } catch {
      // The server independently expires the request.
    }
  };

  const cancel = () => {
    clear();
    setState({ active: false, request: null });
    navigate('/', { replace: true });
  };

  return { ...state, clear, cancel };
}
