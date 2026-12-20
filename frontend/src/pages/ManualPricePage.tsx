// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  FormGroup,
  Grid,
  GridItem,
  Label,
  PageSection,
  PageSectionVariants,
  Spinner,
  Content,
  ContentVariants,
  Title,
} from '@patternfly/react-core';
import { useParams } from 'react-router-dom';
import { useProducts, usePrices, useCreatePrice, useHoldings } from '../api/queries';
import type { Product } from '../types';
import { localDateStr, formatDate, formatPrice } from '../utils/format';
import { FRESH_DAYS, STALE_DAYS, daysSince, heldManualProducts } from '../utils/manualPrices';
import { renderLoadingState } from '../components/QueryStateGuard';
import FrDatePicker from '../components/FrDatePicker';
import { extractApiErrorMessage } from '../utils/errors';
import { useFlashFlag } from '../hooks/useFlashFlag';
import './transactions/transactions.css';

/** How long the "price saved" confirmation stays visible. */
const SUCCESS_ALERT_MS = 3000;
const today = () => localDateStr();

function PriceAgeBadge({ dateStr }: { dateStr: string | null }) {
  const { t } = useTranslation();
  if (!dateStr) {
    return (
      <Label color="red" isCompact>
        {t('manualPrices.noPriceWarning')}
      </Label>
    );
  }
  const days = daysSince(dateStr);
  if (days <= FRESH_DAYS) {
    return (
      <Label color="green" isCompact>
        {t('manualPrices.updatedDaysAgo', { days })}
      </Label>
    );
  }
  if (days <= STALE_DAYS) {
    return (
      <Label color="orange" isCompact>
        {t('manualPrices.updatedDaysAgo', { days })}
      </Label>
    );
  }
  return (
    <Label color="red" isCompact>
      {t('manualPrices.daysWithoutUpdate', { days })}
    </Label>
  );
}

// ─── Per-product form card ────────────────────────────────────────────────────

interface ProductCardProps {
  product: Product;
}

function ProductCard({ product }: ProductCardProps) {
  const { t } = useTranslation();
  const { data: prices, isLoading: pricesLoading } = usePrices(product.ticker);
  const createPrice = useCreatePrice();

  const [date, setDate] = useState<string>(today());
  const [price, setPrice] = useState<number>(0);
  const [successVisible, flashSuccess] = useFlashFlag(SUCCESS_ALERT_MS);

  // Pre-fill price with the latest known value when prices load
  useEffect(() => {
    if (prices && prices.length > 0) {
      setPrice(prices[0].price);
    }
  }, [prices]);

  const latestPrice = prices && prices.length > 0 ? prices[0] : null;
  const currency = product.currency || 'EUR';

  const handleSave = async () => {
    try {
      await createPrice.mutateAsync({
        ticker: product.ticker,
        date,
        price,
        currency,
        source: 'manual',
      });
      flashSuccess();
    } catch {
      // Error handling is left to the mutation's built-in error state
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <div className="tx-inline-group">
            {product.name}
            <Badge isRead>{product.ticker}</Badge>
          </div>
        </CardTitle>
      </CardHeader>
      <CardBody>
        {/* Last known price */}
        <div className="tx-mb-1">
          {pricesLoading ? (
            <Spinner size="sm" aria-label={t('common.loading')} />
          ) : latestPrice ? (
            <Content>
              <Content component={ContentVariants.p}>
                <strong>{t('manualPrices.lastKnownPrice')}</strong>{' '}
                {formatPrice(latestPrice.price, latestPrice.currency)}{' '}
                <span className="tx-price-date">
                  ({formatDate(latestPrice.date)})
                </span>
                {' '}
                <PriceAgeBadge dateStr={latestPrice.date} />
              </Content>
            </Content>
          ) : (
            <Content>
              <Content
                component={ContentVariants.p}
                className="tx-empty-note"
              >
                {t('manualPrices.noPriceRecorded')}{' '}
                <PriceAgeBadge dateStr={null} />
              </Content>
            </Content>
          )}
        </div>

        {/* Entry form */}
        <Grid hasGutter>
          <GridItem span={6}>
            <FormGroup label={t('common.date')} fieldId={`date-${product.ticker}`}>
              <FrDatePicker
                id={`date-${product.ticker}`}
                value={date}
                onChange={(iso) => setDate(iso)}
              />
            </FormGroup>
          </GridItem>

          <GridItem span={3}>
            <FormGroup
              label={t('manualPrices.priceLabel', { currency })}
              fieldId={`price-${product.ticker}`}
            >
              <input
                id={`price-${product.ticker}`}
                type="number"
                min={0}
                step={0.0001}
                value={price || ''}
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  if (!isNaN(val)) setPrice(val);
                  else setPrice(0);
                }}
                className="tx-input tx-input--full"
              />
            </FormGroup>
          </GridItem>

          <GridItem span={12}>
            <Button
              variant="primary"
              onClick={handleSave}
              isDisabled={createPrice.isPending || price <= 0 || !date}
              isLoading={createPrice.isPending}
            >
              {createPrice.isPending ? (
                <>
                  <Spinner size="sm" aria-label={t('common.saving')} />
                  &nbsp;{t('common.saving')}
                </>
              ) : (
                t('common.save')
              )}
            </Button>
          </GridItem>

          {createPrice.isError && (
            <GridItem span={12}>
              <Alert
                variant="danger"
                isInline
                title={extractApiErrorMessage(createPrice.error, t('error.saveFailed'))}
              />
            </GridItem>
          )}

          {successVisible && (
            <GridItem span={12}>
              <Alert variant="success" isInline title={t('manualPrices.savedSuccess')} />
            </GridItem>
          )}
        </Grid>
      </CardBody>
    </Card>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function ManualPricePage() {
  const { t } = useTranslation();
  const { portfolioId } = useParams<{ portfolioId: string }>();
  const { data: products, isLoading: productsLoading, isError } = useProducts();
  const { data: holdings, isLoading: holdingsLoading } = useHoldings(portfolioId);
  const isLoading = productsLoading || holdingsLoading;

  const manualProducts = heldManualProducts(products, holdings);

  if (isLoading) return renderLoadingState(t('common.loading'));

  if (isError) {
    return (
      <PageSection hasBodyWrapper={false} variant={PageSectionVariants.default}>
        <Alert variant="danger" isInline title={t('error.loadingPrices')} />
      </PageSection>
    );
  }

  return (
    <PageSection hasBodyWrapper={false} variant={PageSectionVariants.default}>
      <Title headingLevel="h1" size="xl" className="tx-mb-05">
        {t('manualPrices.title')}
      </Title>

      <Content className="tx-mb-15">
        <Content component={ContentVariants.p}>
          {t('manualPrices.description')}
        </Content>
      </Content>

      {manualProducts.length === 0 ? (
        <Content>
          <Content
            component={ContentVariants.p}
            className="tx-empty-note"
          >
            {t('configGenerale.noManualProducts')}
          </Content>
        </Content>
      ) : (
        <Grid hasGutter>
          {manualProducts.map((product) => (
            <GridItem key={product.ticker} span={6}>
              <ProductCard product={product} />
            </GridItem>
          ))}
        </Grid>
      )}
    </PageSection>
  );
}
