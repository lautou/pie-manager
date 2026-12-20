// SPDX-License-Identifier: AGPL-3.0-or-later
import { useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardTitle,
  Checkbox,
  Label,
  PageSection,
  PageSectionVariants,
  Spinner,
  Content,
  ContentVariants,
  Title,
} from '@patternfly/react-core';
import { Table, Thead, Tbody, Tr, Th, Td } from '@patternfly/react-table';
import { DownloadIcon, UploadIcon } from '@patternfly/react-icons';
import { useValidateImport, useCommitImport } from '../api/queries';
import type { ImportRowResult } from '../api/queries';
import { extractApiErrorMessage, translateCodedDetail } from '../utils/errors';
import { formatDate, formatNumber } from '../utils/format';
import './transactions/transactions.css';

function StatusLabel({ status }: { status: ImportRowResult['status'] }) {
  const { t } = useTranslation();
  if (status === 'ok') return <Label color="green" isCompact>{t('import.status.ok')}</Label>;
  if (status === 'duplicate') return <Label color="orange" isCompact>{t('import.status.duplicate')}</Label>;
  return <Label color="red" isCompact>{t('import.status.error')}</Label>;
}

// Quantities, prices and fee amounts as entered: up to 6 decimals (a fractional share or a
// JPY rate), no forced trailing zeros.
const formatImported = (value: number): string => formatNumber(value, { maximumFractionDigits: 6 });

// Row errors and warnings come coded from the backend, each translated under apiErrors.<code>.
const translateAll = (details: ImportRowResult['errors']): string => details.map(translateCodedDetail).join(' ');

function RowDetail({ row }: { row: ImportRowResult }) {
  const { t } = useTranslation();
  if (row.status === 'error') {
    return <span className="tx-text-danger">{translateAll(row.errors)}</span>;
  }
  if (row.status === 'duplicate' && row.duplicate_of) {
    return row.duplicate_of.kind === 'db'
      ? <span>{t('import.duplicateOfDb', { id: row.duplicate_of.transaction_id })}</span>
      : <span>{t('import.duplicateOfFile', { row: row.duplicate_of.row_number })}</span>;
  }
  return row.warnings.length > 0 ? <span>{translateAll(row.warnings)}</span> : null;
}

// Fee lines of a transaction row, each in its own currency; a "Frais lié" row points at the
// row it is attached to instead (it is imported as one of that row's fees).
function FeesCell({ row }: { row: ImportRowResult }) {
  const { t } = useTranslation();
  const resolved = row.resolved;
  if (resolved?.linked_to_row != null) return <span>{t('import.linkedTo', { row: resolved.linked_to_row })}</span>;
  if (!resolved || resolved.fees.length === 0) return <span>—</span>;
  return <span>{resolved.fees.map((f) => `${f.ticker} ${formatImported(f.amount)} ${f.currency}`).join(', ')}</span>;
}

export default function TransactionImportPage() {
  const { t } = useTranslation();
  const { portfolioId } = useParams<{ portfolioId: string }>();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<ImportRowResult[] | null>(null);
  const [included, setIncluded] = useState<Set<number>>(new Set());
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const validateImport = useValidateImport();
  const commitImport = useCommitImport();

  const handleDownloadTemplate = () => {
    // The filename is part of the URL path itself (not just Content-Disposition/the
    // download attribute) — some WebKit-based browsers (e.g. Epiphany, this app's
    // fallback native-window mode on Linux) otherwise name the downloaded file with a
    // random UUID instead of respecting either.
    const filename = 'modele_import_transactions.xlsx';
    const a = document.createElement('a');
    a.href = `/api/transactions/import/template/${filename}`;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    // The input firing this change is fileInputRef's own element; the check is for TypeScript.
    /* v8 ignore next -- @preserve */
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!selected) return;
    setFile(selected);
    setSuccessMsg(null);
    setErrorMsg(null);
    setRows(null);
    try {
      const result = await validateImport.mutateAsync(selected);
      setRows(result.rows);
      setIncluded(new Set(result.rows.filter((r) => r.status === 'ok').map((r) => r.row_number)));
    } catch (err) {
      setErrorMsg(extractApiErrorMessage(err, String(err)));
    }
  };

  const toggleRow = (rowNumber: number, checked: boolean) => {
    setIncluded((prev) => {
      const next = new Set(prev);
      if (checked) next.add(rowNumber); else next.delete(rowNumber);
      return next;
    });
  };

  const handleCommit = async () => {
    // The confirm button only renders with a validated preview (rows), which always has its file,
    // and the page sits under the /portfolio/:portfolioId route.
    setSuccessMsg(null);
    setErrorMsg(null);
    try {
      const result = await commitImport.mutateAsync({ file: file!, includeRows: Array.from(included), rows: rows!, portfolioId: portfolioId! });
      setSuccessMsg(t('import.successMessage', { count: result.imported_count }));
      setRows(null);
      setFile(null);
      setIncluded(new Set());
    } catch (err) {
      setErrorMsg(t('import.errorMessage', { message: extractApiErrorMessage(err, String(err)) }));
    }
  };

  const summary = rows ? {
    ok: rows.filter((r) => r.status === 'ok').length,
    errors: rows.filter((r) => r.status === 'error').length,
    duplicates: rows.filter((r) => r.status === 'duplicate').length,
  } : null;

  return (
    <PageSection hasBodyWrapper={false} variant={PageSectionVariants.default}>
      <Title headingLevel="h1" size="xl" className="tx-mb-05">
        {t('import.title')}
      </Title>
      <Content className="tx-mb-1">
        <Content component={ContentVariants.p}>{t('import.intro')}</Content>
      </Content>

      <Card className="tx-mb-15">
        <CardBody>
          <div className="tx-import-actions">
            <Button variant="secondary" icon={<DownloadIcon />} onClick={handleDownloadTemplate}>
              {t('import.downloadTemplate')}
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx"
              data-testid="import-file-input"
              className="tx-hidden"
              onChange={handleFileChange}
            />
            <Button
              variant="primary"
              icon={<UploadIcon />}
              isLoading={validateImport.isPending}
              isDisabled={validateImport.isPending}
              onClick={() => fileInputRef.current?.click()}
            >
              {t('import.chooseFile')}
            </Button>
          </div>
        </CardBody>
      </Card>

      {validateImport.isPending && (
        <div className="tx-import-validating">
          <Spinner size="md" aria-label={t('import.validating')} />
          <span>{t('import.validating')}</span>
        </div>
      )}

      {errorMsg && (
        <Alert variant="danger" isInline title={t('error.generic')} className="tx-mb-1">
          {errorMsg}
        </Alert>
      )}

      {successMsg && (
        <Alert variant="success" isInline title={t('import.title')} className="tx-mb-1">
          {successMsg}
        </Alert>
      )}

      {rows && summary && (
        <Card>
          <CardTitle>{t('import.summary', summary)}</CardTitle>
          <CardBody>
            <div className="tx-import-table-wrap">
              <Table aria-label={t('import.title')} variant="compact">
                <Thead>
                  <Tr>
                    <Th>{t('import.columns.include')}</Th>
                    <Th>{t('import.columns.rowNumber')}</Th>
                    <Th>{t('import.columns.status')}</Th>
                    <Th>{t('import.columns.sens')}</Th>
                    <Th>{t('import.columns.portfolio')}</Th>
                    <Th>{t('import.columns.account')}</Th>
                    <Th>{t('import.columns.ticker')}</Th>
                    <Th>{t('import.columns.date')}</Th>
                    <Th>{t('import.columns.quantity')}</Th>
                    <Th>{t('import.columns.unitPrice')}</Th>
                    <Th>{t('import.columns.currency')}</Th>
                    <Th>{t('import.columns.fees')}</Th>
                    <Th>{t('import.columns.error')}</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {rows.map((row) => (
                    <Tr key={row.row_number}>
                      <Td dataLabel={t('import.columns.include')}>
                        <Checkbox
                          id={`import-include-${row.row_number}`}
                          aria-label={t('import.columns.include')}
                          isChecked={included.has(row.resolved?.linked_to_row ?? row.row_number)}
                          isDisabled={row.status === 'error' || row.resolved?.linked_to_row != null}
                          onChange={(_e, checked) => toggleRow(row.row_number, checked)}
                        />
                      </Td>
                      <Td dataLabel={t('import.columns.rowNumber')}>{row.row_number}</Td>
                      <Td dataLabel={t('import.columns.status')}><StatusLabel status={row.status} /></Td>
                      <Td dataLabel={t('import.columns.sens')}>{row.sens}</Td>
                      <Td dataLabel={t('import.columns.portfolio')}>{row.resolved?.portfolio_name ?? '—'}</Td>
                      <Td dataLabel={t('import.columns.account')}>{row.resolved?.account_name ?? '—'}</Td>
                      <Td dataLabel={t('import.columns.ticker')}>{row.resolved?.ticker ?? '—'}</Td>
                      <Td dataLabel={t('import.columns.date')}>{row.resolved ? formatDate(row.resolved.date) : '—'}</Td>
                      <Td dataLabel={t('import.columns.quantity')}>{row.resolved ? formatImported(row.resolved.quantity) : '—'}</Td>
                      <Td dataLabel={t('import.columns.unitPrice')}>{row.resolved ? formatImported(row.resolved.unit_price) : '—'}</Td>
                      <Td dataLabel={t('import.columns.currency')}>{row.resolved?.currency ?? '—'}</Td>
                      <Td dataLabel={t('import.columns.fees')}><FeesCell row={row} /></Td>
                      <Td dataLabel={t('import.columns.error')}><RowDetail row={row} /></Td>
                    </Tr>
                  ))}
                </Tbody>
              </Table>
            </div>

            <Button
              variant="primary"
              isLoading={commitImport.isPending}
              isDisabled={commitImport.isPending || included.size === 0}
              onClick={handleCommit}
            >
              {t('import.confirmImport', { count: included.size })}
            </Button>
          </CardBody>
        </Card>
      )}
    </PageSection>
  );
}
