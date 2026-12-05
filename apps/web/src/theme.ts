'use client';

/**
 * Google Workspace-inspired Material theme: white surfaces on a light blue-grey canvas,
 * Google blue primary, generous rounding and flat (border-based) elevation.
 */

import { createTheme } from '@mui/material/styles';

/** Shared colour tokens, reused by components for Gmail-like states. */
export const tokens = {
  canvas: '#f6f8fc',
  surface: '#ffffff',
  searchFill: '#eaf1fb',
  selected: '#d3e3fd',
  hover: '#f2f6fc',
  outBubble: '#d3e3fd',
  inBubble: '#ffffff',
  border: '#e0e3e7',
  textSecondary: '#444746',
} as const;

export const theme = createTheme({
  palette: {
    mode: 'light',
    primary: { main: '#1a73e8', dark: '#1557b0', light: '#e8f0fe' },
    secondary: { main: '#188038' },
    error: { main: '#d93025' },
    warning: { main: '#e37400' },
    success: { main: '#188038' },
    background: { default: tokens.canvas, paper: tokens.surface },
    text: { primary: '#1f1f1f', secondary: tokens.textSecondary },
    divider: tokens.border,
  },
  shape: { borderRadius: 12 },
  typography: {
    fontFamily: 'Roboto, "Helvetica Neue", Arial, sans-serif',
    h6: { fontWeight: 400, fontSize: '1.375rem' },
    subtitle1: { fontWeight: 500 },
    button: { textTransform: 'none', fontWeight: 500 },
  },
  components: {
    MuiAppBar: {
      defaultProps: { elevation: 0, color: 'transparent' },
    },
    MuiPaper: {
      defaultProps: { elevation: 0 },
      styleOverrides: { rounded: { borderRadius: 16 } },
    },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: { root: { borderRadius: 20, paddingInline: 16 } },
    },
    MuiChip: {
      styleOverrides: { root: { borderRadius: 8, fontWeight: 500 } },
    },
    MuiListItemButton: {
      styleOverrides: {
        root: {
          '&.Mui-selected': { backgroundColor: tokens.selected },
          '&.Mui-selected:hover': { backgroundColor: tokens.selected },
        },
      },
    },
    MuiTooltip: {
      styleOverrides: { tooltip: { fontSize: '0.75rem', backgroundColor: '#3c4043' } },
    },
  },
});
