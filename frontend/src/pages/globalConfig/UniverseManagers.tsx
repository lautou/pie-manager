// SPDX-License-Identifier: AGPL-3.0-or-later
/** The code-keyed universe managers of Configuration générale, each a CrudManager config:
 *  macro regions, country / sector / bond performance and equity premium universes. */
import { useTranslation } from 'react-i18next';
import {
  useMacroRegions, useCreateMacroRegion, useUpdateMacroRegion, useDeleteMacroRegion,
  useCountryPerfConfigs, useCreateCountryPerfConfig, useUpdateCountryPerfConfig, useDeleteCountryPerfConfig,
  useSectorPerfConfigs, useCreateSectorPerfConfig, useUpdateSectorPerfConfig, useDeleteSectorPerfConfig,
  useEquityPremiumConfigs, useCreateEquityPremiumConfig, useUpdateEquityPremiumConfig, useDeleteEquityPremiumConfig,
  useBondPerfConfigs, useCreateBondPerfConfig, useUpdateBondPerfConfig, useDeleteBondPerfConfig,
} from '../../api/queries';
import CrudManager from '../../components/CrudManager';
import type { BondPerfConfig, CountryPerfConfig, EquityPremiumConfig, MacroRegionConfig, SectorPerfConfig } from '../../types';

// ── Macro indicators region manager ───────────────────────────────────────

const EMPTY_REGION_FORM: MacroRegionConfig = {
  code: '', label: '', equity_ticker: '', bond_ticker: '', equity_label: '', bond_label: '',
};

export function RegionManager() {
  const { t } = useTranslation();
  const { data: regions = [], refetch } = useMacroRegions();
  // Each call refreshes the list and the figures computed from it.
  const create = useCreateMacroRegion();
  const update = useUpdateMacroRegion();
  const remove = useDeleteMacroRegion();

  const onMutated = () => {
    refetch();
  };

  return (
    <CrudManager<MacroRegionConfig>
      items={regions}
      emptyForm={EMPTY_REGION_FORM}
      codeLabel={t('indicators.regionCode')}
      codePlaceholder={t('common.example', { value: 'de' })}
      codeValidationMessage={t('indicators.validation.codeRequired')}
      fields={[
        { key: 'label', label: t('indicators.regionLabel'), placeholder: t('common.example', { value: t('configGenerale.examples.germany') }), validationMessage: t('indicators.validation.labelRequired') },
        { key: 'equity_label', label: t('indicators.regionEquityLabel'), placeholder: t('common.example', { value: 'DAX 40' }), validationMessage: t('indicators.validation.equityLabelRequired') },
        { key: 'equity_ticker', label: t('indicators.tickerEquity'), placeholder: t('common.example', { value: '^GDAXI' }), monospace: true, validationMessage: t('indicators.validation.equityTickerRequired') },
        { key: 'bond_label', label: t('indicators.regionBondLabel'), placeholder: t('common.example', { value: t('configGenerale.examples.bund') }), validationMessage: t('indicators.validation.bondLabelRequired') },
        { key: 'bond_ticker', label: t('indicators.tickerBond'), placeholder: t('common.example', { value: 'BUND' }), monospace: true, validationMessage: t('indicators.validation.bondTickerRequired') },
      ]}
      modalOrder={['label', 'equity_ticker', 'equity_label', 'bond_ticker', 'bond_label']}
      validationOrder={['label', 'equity_ticker', 'bond_ticker', 'equity_label', 'bond_label']}
      ariaNoun=""
      countLabel={t('indicators.regionCount', { count: regions.length })}
      newLabel={t('indicators.newRegion')}
      editLabel={t('indicators.editRegion')}
      emptyLabel={t('indicators.noRegions')}
      deleteConfirmMessage={(item) => t('indicators.deleteRegionConfirm', { name: `${item.code} — ${item.label}` })}
      onCreate={create}
      onUpdate={update}
      onDelete={remove}
      onMutated={onMutated}
    />
  );
}

// ── Market Country Manager (country-performance leaderboard universe) ──────

const EMPTY_COUNTRY_FORM: CountryPerfConfig = { code: '', label: '', index_ticker: '', currency: '', index_label: '' };

export function MarketCountryManager() {
  const { t } = useTranslation();
  const { data: countries = [], refetch } = useCountryPerfConfigs();
  // Each call refreshes the list and the figures computed from it.
  const create = useCreateCountryPerfConfig();
  const update = useUpdateCountryPerfConfig();
  const remove = useDeleteCountryPerfConfig();

  const onMutated = () => {
    refetch();
  };

  return (
    <CrudManager<CountryPerfConfig>
      items={countries}
      emptyForm={EMPTY_COUNTRY_FORM}
      codeLabel={t('marketPerformance.countryCode')}
      codePlaceholder={t('common.example', { value: 'de' })}
      codeValidationMessage={t('marketPerformance.validation.codeRequired')}
      fields={[
        { key: 'label', label: t('marketPerformance.countryLabel'), placeholder: t('common.example', { value: t('configGenerale.examples.germany') }), validationMessage: t('marketPerformance.validation.labelRequired') },
        { key: 'index_label', label: t('marketPerformance.indexLabel'), placeholder: t('common.example', { value: 'DAX 40' }), validationMessage: t('marketPerformance.validation.indexLabelRequired') },
        { key: 'index_ticker', label: t('marketPerformance.indexTicker'), placeholder: t('common.example', { value: '^GDAXI' }), monospace: true, validationMessage: t('marketPerformance.validation.indexTickerRequired') },
        { key: 'currency', label: t('marketPerformance.currency'), placeholder: t('common.example', { value: 'EUR' }), monospace: true, transform: (v) => v.toUpperCase(), validationMessage: t('marketPerformance.validation.currencyRequired') },
      ]}
      validationOrder={['label', 'index_ticker', 'currency', 'index_label']}
      // "pays" distinguishes these from RegionManager's bare "Modifier fr"/"Supprimer fr" —
      // both managers can have a row with the same code (e.g. "fr"), which made their
      // aria-labels collide on the same page until this was caught in a real browser check
      // (unit tests used non-overlapping fixture codes, hiding it).
      ariaNoun={t('configGenerale.ariaNoun.country')}
      countLabel={t('configGenerale.countryCount', { count: countries.length })}
      newLabel={t('marketPerformance.newCountry')}
      editLabel={t('marketPerformance.editCountry')}
      emptyLabel={t('marketPerformance.noCountries')}
      deleteConfirmMessage={(item) => t('marketPerformance.deleteCountryConfirm', { name: `${item.code} — ${item.label}` })}
      onCreate={create}
      onUpdate={update}
      onDelete={remove}
      onMutated={onMutated}
    />
  );
}

// ── Sector Manager (sector-performance fixed universe) ──────────────────────

const EMPTY_SECTOR_FORM: SectorPerfConfig = { code: '', label: '', index_ticker: '', currency: '', index_label: '' };

export function SectorManager() {
  const { t } = useTranslation();
  const { data: sectors = [], refetch } = useSectorPerfConfigs();
  // Each call refreshes the list and the figures computed from it.
  const create = useCreateSectorPerfConfig();
  const update = useUpdateSectorPerfConfig();
  const remove = useDeleteSectorPerfConfig();

  const onMutated = () => {
    refetch();
  };

  return (
    <CrudManager<SectorPerfConfig>
      items={sectors}
      emptyForm={EMPTY_SECTOR_FORM}
      codeLabel={t('sectorPerformance.sectorCode')}
      codePlaceholder={t('common.example', { value: 'metaux' })}
      codeValidationMessage={t('sectorPerformance.validation.codeRequired')}
      fields={[
        { key: 'label', label: t('sectorPerformance.sectorLabel'), placeholder: t('common.example', { value: t('configGenerale.examples.industrialMetals') }), validationMessage: t('sectorPerformance.validation.labelRequired') },
        { key: 'index_label', label: t('sectorPerformance.indexLabel'), placeholder: t('common.example', { value: 'Invesco DB Base Metals Fund' }), validationMessage: t('sectorPerformance.validation.indexLabelRequired') },
        { key: 'index_ticker', label: t('sectorPerformance.indexTicker'), placeholder: t('common.example', { value: 'DBB' }), monospace: true, validationMessage: t('sectorPerformance.validation.indexTickerRequired') },
        { key: 'currency', label: t('sectorPerformance.currency'), placeholder: t('common.example', { value: 'USD' }), monospace: true, transform: (v) => v.toUpperCase(), validationMessage: t('sectorPerformance.validation.currencyRequired') },
      ]}
      validationOrder={['label', 'index_ticker', 'currency', 'index_label']}
      // "secteur" disambiguates from RegionManager's/MarketCountryManager's own aria-labels —
      // same collision-avoidance rule as "pays" above, applied defensively even though sector
      // codes don't currently overlap either.
      ariaNoun={t('configGenerale.ariaNoun.sector')}
      countLabel={t('sectorPerformance.sectorCount', { count: sectors.length })}
      newLabel={t('sectorPerformance.newSector')}
      editLabel={t('sectorPerformance.editSector')}
      emptyLabel={t('sectorPerformance.noSectors')}
      deleteConfirmMessage={(item) => t('sectorPerformance.deleteSectorConfirm', { name: `${item.code} — ${item.label}` })}
      onCreate={create}
      onUpdate={update}
      onDelete={remove}
      onMutated={onMutated}
    />
  );
}

// ── Equity Premium Manager (equity risk premium universe) ───────────────────

const EMPTY_EQUITY_PREMIUM_FORM: EquityPremiumConfig = {
  code: '', label: '', equity_ticker: '', bond_ticker: '', equity_label: '', bond_label: '',
};

export function EquityPremiumManager() {
  const { t } = useTranslation();
  const { data: countries = [], refetch } = useEquityPremiumConfigs();
  // Each call refreshes the list and the figures computed from it.
  const create = useCreateEquityPremiumConfig();
  const update = useUpdateEquityPremiumConfig();
  const remove = useDeleteEquityPremiumConfig();

  const onMutated = () => {
    refetch();
  };

  return (
    <CrudManager<EquityPremiumConfig>
      items={countries}
      emptyForm={EMPTY_EQUITY_PREMIUM_FORM}
      codeLabel={t('equityPremium.countryCode')}
      codePlaceholder={t('common.example', { value: 'de' })}
      codeValidationMessage={t('equityPremium.validation.codeRequired')}
      fields={[
        { key: 'label', label: t('equityPremium.countryLabel'), placeholder: t('common.example', { value: t('configGenerale.examples.germany') }), validationMessage: t('equityPremium.validation.labelRequired') },
        { key: 'equity_label', label: t('equityPremium.equityLabel'), placeholder: t('common.example', { value: t('configGenerale.examples.germanEquities') }), validationMessage: t('equityPremium.validation.equityLabelRequired') },
        { key: 'equity_ticker', label: t('equityPremium.equityTicker'), placeholder: t('common.example', { value: 'EWG' }), monospace: true, validationMessage: t('equityPremium.validation.equityTickerRequired') },
        { key: 'bond_label', label: t('equityPremium.bondLabel'), placeholder: t('common.example', { value: t('configGenerale.examples.germanBonds') }), validationMessage: t('equityPremium.validation.bondLabelRequired') },
        { key: 'bond_ticker', label: t('equityPremium.bondTicker'), placeholder: t('common.example', { value: 'EXX6.DE' }), monospace: true, validationMessage: t('equityPremium.validation.bondTickerRequired') },
      ]}
      validationOrder={['label', 'equity_ticker', 'bond_ticker', 'equity_label', 'bond_label']}
      // "prime" disambiguates from RegionManager's/MarketCountryManager's own aria-labels —
      // same collision-avoidance rule as "pays"/"secteur" above: these country codes
      // (us/de/fr/...) literally overlap both managers'.
      ariaNoun={t('configGenerale.ariaNoun.premium')}
      countLabel={t('configGenerale.countryCount', { count: countries.length })}
      newLabel={t('equityPremium.newCountry')}
      editLabel={t('equityPremium.editCountry')}
      emptyLabel={t('equityPremium.noCountries')}
      deleteConfirmMessage={(item) => t('equityPremium.deleteCountryConfirm', { name: `${item.code} — ${item.label}` })}
      onCreate={create}
      onUpdate={update}
      onDelete={remove}
      onMutated={onMutated}
    />
  );
}

// ── Bond Performance Manager (sovereign bond market performance universe) ───

const EMPTY_BOND_FORM: BondPerfConfig = { code: '', label: '', index_ticker: '', currency: '', index_label: '' };

export function BondCountryManager() {
  const { t } = useTranslation();
  const { data: countries = [], refetch } = useBondPerfConfigs();
  // Each call refreshes the list and the figures computed from it.
  const create = useCreateBondPerfConfig();
  const update = useUpdateBondPerfConfig();
  const remove = useDeleteBondPerfConfig();

  const onMutated = () => {
    refetch();
  };

  return (
    <CrudManager<BondPerfConfig>
      items={countries}
      emptyForm={EMPTY_BOND_FORM}
      codeLabel={t('bondPerformance.countryCode')}
      codePlaceholder={t('common.example', { value: 'de' })}
      codeValidationMessage={t('bondPerformance.validation.codeRequired')}
      fields={[
        { key: 'label', label: t('bondPerformance.countryLabel'), placeholder: t('common.example', { value: t('configGenerale.examples.germany') }), validationMessage: t('bondPerformance.validation.labelRequired') },
        { key: 'index_label', label: t('bondPerformance.indexLabel'), placeholder: t('common.example', { value: t('configGenerale.examples.germanBonds') }), validationMessage: t('bondPerformance.validation.indexLabelRequired') },
        { key: 'index_ticker', label: t('bondPerformance.indexTicker'), placeholder: t('common.example', { value: 'EXX6.DE' }), monospace: true, validationMessage: t('bondPerformance.validation.indexTickerRequired') },
        { key: 'currency', label: t('bondPerformance.currency'), placeholder: t('common.example', { value: 'EUR' }), monospace: true, transform: (v) => v.toUpperCase(), validationMessage: t('bondPerformance.validation.currencyRequired') },
      ]}
      validationOrder={['label', 'index_ticker', 'currency', 'index_label']}
      // "obligation" disambiguates from RegionManager's/MarketCountryManager's/
      // EquityPremiumManager's own aria-labels — same collision-avoidance rule as "pays"/
      // "secteur"/"prime" above: these country codes (us/de/fr/...) literally overlap all
      // three of those managers.
      ariaNoun={t('configGenerale.ariaNoun.bond')}
      countLabel={t('configGenerale.countryCount', { count: countries.length })}
      newLabel={t('bondPerformance.newCountry')}
      editLabel={t('bondPerformance.editCountry')}
      emptyLabel={t('bondPerformance.noCountries')}
      deleteConfirmMessage={(item) => t('bondPerformance.deleteCountryConfirm', { name: `${item.code} — ${item.label}` })}
      onCreate={create}
      onUpdate={update}
      onDelete={remove}
      onMutated={onMutated}
    />
  );
}
