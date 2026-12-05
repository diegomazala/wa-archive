'use client';

import { Box, Typography } from '@mui/material';
import type { ReactNode } from 'react';

/** Centered icon + message used when a list or panel has nothing to show. */
export function EmptyState({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <Box
      sx={{
        height: '100%',
        display: 'grid',
        placeItems: 'center',
        p: 4,
        textAlign: 'center',
        color: 'text.secondary',
      }}
    >
      <Box>
        <Box sx={{ fontSize: 56, color: 'action.disabled', '& svg': { fontSize: 'inherit' } }}>
          {icon}
        </Box>
        <Typography variant="subtitle1" sx={{ color: 'text.primary', mt: 1 }}>
          {title}
        </Typography>
        {children && <Box sx={{ mt: 1, maxWidth: 420, mx: 'auto' }}>{children}</Box>}
      </Box>
    </Box>
  );
}
