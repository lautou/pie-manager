// SPDX-License-Identifier: AGPL-3.0-or-later
import { useGitHubUpdateStatus } from '../api/queries';
import './common.css';

/** A red dot shown while a newer release is available, nothing otherwise. */
export default function UpdateBadge() {
  const { data: updateStatus } = useGitHubUpdateStatus();
  if (updateStatus?.status !== 'update_available') return null;
  return <span data-testid="update-badge" className="cmn-update-badge" />;
}
