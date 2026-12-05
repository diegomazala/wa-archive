'use client';

/** Contacts table (DataGrid) with quick search, sorting and a link to each 1:1 chat. */

import { Paper, Stack, Typography } from '@mui/material';
import { DataGrid, type GridColDef } from '@mui/x-data-grid';
import type { ContactListItem } from '@wa-archive/db';
import { useRouter } from 'next/navigation';
import { displayName, formatDateTime, jidLabel, withQuery } from '../lib/format';
import { ContactAvatar } from './ContactAvatar';

/** All known people for the selected account(s). */
export function ContactsView({
  contacts,
  account,
}: {
  contacts: ContactListItem[];
  account: string | null;
}) {
  const router = useRouter();
  const columns: GridColDef<ContactListItem>[] = [
    {
      field: 'name',
      headerName: 'Name',
      flex: 1,
      minWidth: 200,
      valueGetter: (_value, row) => displayName(row.name ?? row.pushName, row.phoneJid ?? row.jid),
      renderCell: ({ row, value }) => (
        <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', height: '100%' }}>
          <ContactAvatar label={String(value)} seed={row.jid} size={32} />
          <Typography variant="body2" noWrap sx={{ fontWeight: 500 }}>
            {String(value)}
          </Typography>
        </Stack>
      ),
    },
    { field: 'pushName', headerName: 'Profile name', width: 170 },
    {
      field: 'phoneJid',
      headerName: 'Phone',
      width: 170,
      valueGetter: (value: string | null) => (value ? jidLabel(value) : ''),
    },
    { field: 'groupsInCommon', headerName: 'Groups', type: 'number', width: 100 },
    {
      field: 'lastMessageAt',
      headerName: 'Last message',
      type: 'dateTime',
      width: 190,
      valueFormatter: (value: Date | null) => formatDateTime(value),
    },
    ...(account
      ? []
      : [
          {
            field: 'accountId',
            headerName: 'Account',
            width: 120,
          } satisfies GridColDef<ContactListItem>,
        ]),
  ];
  return (
    <Paper sx={{ p: 1, height: '100%' }}>
      <DataGrid
        rows={contacts}
        columns={columns}
        getRowId={(row) => `${row.accountId}|${row.jid}`}
        onRowClick={({ row }) =>
          router.push(withQuery('/chats', { account, chatAccount: row.accountId, chat: row.jid }))
        }
        showToolbar
        slotProps={{ toolbar: { showQuickFilter: true } }}
        density="comfortable"
        disableRowSelectionOnClick
        sx={{ border: 'none', '& .MuiDataGrid-row': { cursor: 'pointer' } }}
        localeText={{ noRowsLabel: 'No contacts yet' }}
      />
    </Paper>
  );
}
