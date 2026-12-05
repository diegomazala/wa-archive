'use client';

/** Groups table (DataGrid) and, when one is selected, its member list. */

import ChatOutlinedIcon from '@mui/icons-material/ChatOutlined';
import { Box, Button, Chip, Paper, Stack, Typography } from '@mui/material';
import { DataGrid, type GridColDef } from '@mui/x-data-grid';
import type { GroupListItem, GroupMemberView } from '@wa-archive/db';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { displayName, formatDateTime, jidLabel, withQuery } from '../lib/format';
import { ContactAvatar } from './ContactAvatar';

/** Props for the groups page. */
export interface GroupsViewProps {
  groups: GroupListItem[];
  account: string | null;
  selected: {
    accountId: string;
    jid: string;
    name: string;
    /** The account owner's own JID, shown as "You". */
    meJid: string | null;
    members: GroupMemberView[];
  } | null;
}

/** Groups overview with drill-down into members. */
export function GroupsView({ groups, account, selected }: GroupsViewProps) {
  const router = useRouter();
  const columns: GridColDef<GroupListItem>[] = [
    {
      field: 'name',
      headerName: 'Group',
      flex: 1,
      minWidth: 200,
      valueGetter: (_value, row) => displayName(row.name, row.jid),
      renderCell: ({ row, value }) => (
        <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', height: '100%' }}>
          <ContactAvatar label={String(value)} seed={row.jid} group size={32} />
          <Typography variant="body2" noWrap sx={{ fontWeight: 500 }}>
            {String(value)}
          </Typography>
        </Stack>
      ),
    },
    { field: 'memberCount', headerName: 'Members', type: 'number', width: 110 },
    { field: 'messageCount', headerName: 'Messages', type: 'number', width: 110 },
    {
      field: 'lastMessageAt',
      headerName: 'Last activity',
      type: 'dateTime',
      width: 190,
      valueFormatter: (value: Date | null) => formatDateTime(value),
    },
    {
      field: 'tracked',
      headerName: 'Tracked',
      width: 120,
      renderCell: ({ value }) => (
        <Chip
          label={value ? 'Tracked' : 'Not tracked'}
          size="small"
          color={value ? 'success' : 'default'}
          variant="outlined"
        />
      ),
    },
    ...(account
      ? []
      : [
          {
            field: 'accountId',
            headerName: 'Account',
            width: 120,
          } satisfies GridColDef<GroupListItem>,
        ]),
  ];

  return (
    <Stack spacing={2} sx={{ height: '100%', overflowY: 'auto' }}>
      <Paper sx={{ p: 1, height: selected ? 420 : '100%', minHeight: 320 }}>
        <DataGrid
          rows={groups}
          columns={columns}
          getRowId={(row) => `${row.accountId}|${row.jid}`}
          onRowClick={({ row }) =>
            router.push(
              withQuery('/groups', { account, group: row.jid, groupAccount: row.accountId }),
            )
          }
          density="comfortable"
          disableRowSelectionOnClick
          initialState={{ sorting: { sortModel: [{ field: 'lastMessageAt', sort: 'desc' }] } }}
          sx={{ border: 'none', '& .MuiDataGrid-row': { cursor: 'pointer' } }}
          localeText={{ noRowsLabel: 'No groups archived yet' }}
        />
      </Paper>
      {selected && (
        <Paper sx={{ p: 2 }}>
          <Stack direction="row" spacing={2} sx={{ alignItems: 'center', mb: 1 }}>
            <Typography variant="h6" sx={{ flex: 1 }}>
              {selected.name}
            </Typography>
            <Button
              component={Link}
              href={withQuery('/chats', {
                account,
                chatAccount: selected.accountId,
                chat: selected.jid,
              })}
              startIcon={<ChatOutlinedIcon />}
              variant="outlined"
            >
              Open chat
            </Button>
          </Stack>
          {selected.members.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              No membership recorded yet. It appears after WhatsApp sends group metadata or
              membership changes.
            </Typography>
          ) : (
            <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {selected.members.map((m) => {
                const isMe = m.memberJid === selected.meJid || m.phoneJid === selected.meJid;
                const name = isMe ? 'You' : displayName(m.name, m.phoneJid ?? m.memberJid);
                return (
                  <Stack
                    component="li"
                    key={m.memberJid}
                    direction="row"
                    spacing={1.5}
                    sx={{ alignItems: 'center', py: 1, opacity: m.leftAt ? 0.55 : 1 }}
                  >
                    <ContactAvatar label={name} seed={m.memberJid} size={32} />
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="body2" noWrap sx={{ fontWeight: 500 }}>
                        {name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {jidLabel(m.phoneJid ?? m.memberJid)}
                        {m.joinedAt ? ` · joined ${formatDateTime(m.joinedAt)}` : ''}
                        {m.leftAt ? ` · left ${formatDateTime(m.leftAt)}` : ''}
                      </Typography>
                    </Box>
                    {m.role !== 'member' && (
                      <Chip
                        label={m.role === 'superadmin' ? 'Owner' : 'Admin'}
                        size="small"
                        color="primary"
                        variant="outlined"
                      />
                    )}
                    {m.leftAt && <Chip label="Left" size="small" />}
                  </Stack>
                );
              })}
            </Box>
          )}
        </Paper>
      )}
    </Stack>
  );
}
