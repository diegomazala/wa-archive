'use client';

import ErrorOutlineIcon from '@mui/icons-material/ErrorOutlineOutlined';
import { Button, Paper, Typography } from '@mui/material';
import { EmptyState } from '../components/EmptyState';

/** Route-level error boundary: keeps the shell and offers a retry instead of a blank page. */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <Paper sx={{ height: '100%' }}>
      <EmptyState icon={<ErrorOutlineIcon />} title="Something went wrong">
        <Typography variant="body2" sx={{ mb: 2 }}>
          {error.message.includes('ECONNREFUSED')
            ? 'Cannot reach the database. Is Postgres running (docker compose up -d)?'
            : 'The page could not be loaded. Check the server logs for details.'}
        </Typography>
        <Button variant="contained" onClick={reset}>
          Try again
        </Button>
      </EmptyState>
    </Paper>
  );
}
