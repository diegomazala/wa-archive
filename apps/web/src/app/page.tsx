import { redirect } from 'next/navigation';

/** The archive opens on the chat list. */
export default function Home() {
  redirect('/chats');
}
