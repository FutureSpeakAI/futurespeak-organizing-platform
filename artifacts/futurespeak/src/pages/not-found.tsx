import { Link } from 'wouter';
import { Page, Empty } from '@/components/shell';

export default function NotFound() {
  return (
    <Page narrow>
      <Empty title="This page does not exist" body="The link may be outdated, or the story may have moved.">
        <div className="flex gap-2"><Link href="/" className="btn btn-ink">Front page</Link><Link href="/search" className="btn btn-outline">Search</Link></div>
      </Empty>
    </Page>
  );
}
