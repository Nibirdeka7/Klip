import {cookies} from 'next/headers';
import {redirect} from 'next/navigation';

export default async function HomePage() {
  const cookieStore = await cookies();
  if (cookieStore.has('klip_session')) {
    redirect('/dashboard');
  }
  redirect('/sign-in');
}
