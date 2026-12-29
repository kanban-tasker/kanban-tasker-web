import { createTheme } from '@mui/material';

// Shared by the app and isolated presentation acceptance; no alternate QA theme.
export function createAppTheme(mode: 'light' | 'dark') {
  return createTheme({
    components: {
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: {
            borderRadius: 9, paddingInline: 16, minHeight: 36,
            variants: [
              { props: { variant: 'contained', color: 'primary' }, style: { backgroundColor: '#2563eb', color: '#fff', '&:hover': { backgroundColor: '#1d4ed8' }, '&.Mui-disabled': { backgroundColor: mode === 'dark' ? '#303a48' : '#e1e7f0', color: mode === 'dark' ? '#8c9aad' : '#65758b' } } },
              { props: { variant: 'outlined', color: 'primary' }, style: { borderColor: mode === 'dark' ? '#405473' : '#c6d6ee' } },
            ],
          },
        },
      },
      MuiButtonBase: { styleOverrides: { root: { '&.Mui-focusVisible': { outline: '2px solid var(--kt-focus)', outlineOffset: 3 } } } },
      MuiOutlinedInput: { styleOverrides: { root: { borderRadius: 9, backgroundColor: mode === 'dark' ? '#171d26' : '#fff' } } },
      MuiChip: { styleOverrides: { root: { fontWeight: 600 } } },
      MuiDialog: { styleOverrides: {
        container: {
          boxSizing: 'border-box',
          padding: 'env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)',
        },
        paper: {
          border: '1px solid var(--kt-border)',
          borderRadius: 16,
          boxShadow: '0 18px 64px rgba(8, 19, 40, 0.24), 0 3px 12px rgba(8, 19, 40, 0.12)',
          overflowWrap: 'anywhere',
          '@media (max-width: 600px), (max-height: 480px)': {
            '&:not(.MuiDialog-paperFullScreen)': { margin: 12, maxHeight: 'calc(100% - 24px)' },
            '&.MuiDialog-paperFullWidth': { width: 'calc(100% - 24px)' },
          },
          '@media (max-height: 480px)': {
            // Keep the form reachable when the keyboard or landscape viewport
            // leaves too little space between the fixed title and actions.
            '& .MuiDialogContent-root': { minHeight: 96 },
          },
        },
      } },
      MuiDialogTitle: { styleOverrides: {
        root: {
          fontSize: '1.2rem', fontWeight: 650, lineHeight: 1.4, letterSpacing: '-0.015em',
          backgroundColor: 'var(--kt-surface-soft)', borderBottom: '1px solid var(--kt-border)',
          padding: '18px 24px',
          '@media (max-width: 600px), (max-height: 480px)': { padding: '14px 16px' },
        },
      } },
      MuiDialogContent: { styleOverrides: {
        root: {
          overscrollBehavior: 'contain',
          '.MuiDialogTitle-root + &': { paddingTop: 18 },
          '@media (max-width: 600px), (max-height: 480px)': { paddingInline: 16, paddingBottom: 16 },
        },
      } },
      MuiDialogActions: { defaultProps: { disableSpacing: true }, styleOverrides: {
        root: {
          gap: 8, padding: '14px 24px', flexWrap: 'wrap',
          borderTop: '1px solid var(--kt-border)', backgroundColor: 'var(--kt-surface-soft)',
          '& > .MuiButton-root': { minWidth: 0, maxWidth: '100%', whiteSpace: 'normal' },
          '@media (max-width: 600px), (max-height: 480px)': {
            padding: '12px 16px',
            '& > .MuiButton-root': { flex: '1 1 auto', minHeight: 40, paddingInline: 12 },
          },
        },
      } },
      MuiAlert: { styleOverrides: { root: { borderRadius: 10 } } },
      MuiSnackbar: { styleOverrides: { root: ({ theme, ownerState }) => {
        const { vertical = 'bottom', horizontal = 'left' } = ownerState.anchorOrigin ?? {};
        return {
          [vertical]: `calc(8px + env(safe-area-inset-${vertical}))`,
          left: 'calc(8px + env(safe-area-inset-left))',
          right: 'calc(8px + env(safe-area-inset-right))',
          maxWidth: 'calc(100% - 16px - env(safe-area-inset-left) - env(safe-area-inset-right))',
          [theme.breakpoints.up('sm')]: {
            [vertical]: `calc(24px + env(safe-area-inset-${vertical}))`,
            left: horizontal === 'left' ? 'calc(24px + env(safe-area-inset-left))'
              : horizontal === 'center' ? 'calc((100% + env(safe-area-inset-left) - env(safe-area-inset-right)) / 2)' : 'auto',
            right: horizontal === 'right' ? 'calc(24px + env(safe-area-inset-right))' : 'auto',
            maxWidth: 'calc(100% - 48px - env(safe-area-inset-left) - env(safe-area-inset-right))',
          },
        };
      } } },
      MuiTooltip: { styleOverrides: { tooltip: { borderRadius: 7, fontSize: '0.75rem' } } },
      MuiDrawer: { styleOverrides: { paper: { backgroundImage: 'none' } } },
      MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
    },
    palette: {
      background: {
        default: mode === 'dark' ? '#11151c' : '#f5f7fb',
        paper: mode === 'dark' ? '#1b212b' : '#ffffff',
      },
      divider: mode === 'dark' ? '#303a48' : '#e1e7f0',
      mode,
      primary: {
        contrastText: mode === 'dark' ? '#11151c' : '#ffffff',
        main: mode === 'dark' ? '#8bb6ff' : '#245dcc',
      },
      secondary: { main: mode === 'dark' ? '#a7b4c8' : '#52627a' },
      text: {
        primary: mode === 'dark' ? '#e8eef8' : '#1b2940',
        secondary: mode === 'dark' ? '#a7b4c8' : '#52627a',
      },
    },
    shape: { borderRadius: 10 },
    typography: {
      button: { fontWeight: 600, textTransform: 'none' },
      fontFamily: '"Segoe UI", Inter, system-ui, sans-serif',
      h1: { fontSize: '1.75rem', fontWeight: 650, letterSpacing: '-0.035em', lineHeight: 1.25 },
      h2: { fontSize: '1.06rem', fontWeight: 650, letterSpacing: '-0.015em', lineHeight: 1.4 },
      h6: { fontWeight: 650 },
      body1: { lineHeight: 1.6 },
      body2: { lineHeight: 1.55 },
    },
  });
}
