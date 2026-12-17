// SPDX-License-Identifier: AGPL-3.0-or-later
import { useAppVersion } from '../api/queries';
import '../components/common.css';

/** The running version, shown in every masthead once the backend reports it. */
export default function AppVersion() {
  const { data } = useAppVersion();
  if (!data?.version) return null;
  return (
    <span className="cmn-app-version">
      v{data.version}
    </span>
  );
}
