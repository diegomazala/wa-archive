'use client';

import GroupsIcon from '@mui/icons-material/Groups';
import { Avatar } from '@mui/material';
import { colorFor, initials } from '../lib/format';

/** Coloured initials avatar (Google style); groups get a group icon. */
export function ContactAvatar({
  label,
  seed,
  group = false,
  size = 40,
}: {
  label: string;
  seed: string;
  group?: boolean;
  size?: number;
}) {
  return (
    <Avatar
      sx={{
        bgcolor: colorFor(seed),
        width: size,
        height: size,
        fontSize: size * 0.4,
        fontWeight: 500,
      }}
    >
      {group ? <GroupsIcon sx={{ fontSize: size * 0.6 }} /> : initials(label)}
    </Avatar>
  );
}
