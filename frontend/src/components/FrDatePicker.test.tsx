// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for FrDatePicker component.
 *
 * FrDatePicker wraps PatternFly's DatePicker with French locale helpers.
 * PatternFly's DatePicker uses ResizeObserver and CSS variables that are
 * unavailable in jsdom, so we mock it completely.
 *
 * We test:
 * 1. The mocked DatePicker receives the correct props (value converted from ISO,
 *    correct callbacks, placeholder, disabled state).
 * 2. The onChange callback is called with the right ISO string when PatternFly
 *    fires its callback with a valid Date.
 * 3. The onChange callback is called with '' when PatternFly fires with no string.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import type { ComponentProps } from 'react';
import FrDatePicker from './FrDatePicker';
import { dateFormat, dateParse } from './FrDatePicker.utils';
import i18n from '../i18n';

// ---------------------------------------------------------------------------
// Capture the props passed to PatternFly DatePicker
// ---------------------------------------------------------------------------

type DatePickerProps = ComponentProps<'input'> & {
  value?: string;
  dateFormat?: (date: Date) => string;
  dateParse?: (value: string) => Date;
  placeholder?: string;
  isDisabled?: boolean;
  onChange?: (evt: Event, strVal: string, date?: Date) => void;
  appendTo?: () => HTMLElement;
  id?: string;
};

let capturedProps: DatePickerProps | null = null;

vi.mock('@patternfly/react-core', () => ({
  DatePicker: (props: DatePickerProps) => {
    capturedProps = props;
    return null; // No DOM output needed — we inspect props directly
  },
}));

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('FrDatePicker', () => {
  beforeEach(() => {
    capturedProps = null;
    vi.clearAllMocks();
  });

  it('passes the ISO value in dd/mm/yyyy display format, with the French date helpers', () => {
    render(<FrDatePicker value="2025-01-15" onChange={() => {}} />);
    expect(capturedProps!.value).toBe('15/01/2025');
    expect(capturedProps!.dateFormat).toBe(dateFormat);
    expect(capturedProps!.dateParse).toBe(dateParse);
  });

  it('passes an empty string as value when the ISO value is empty', () => {
    render(<FrDatePicker value="" onChange={() => {}} />);
    expect(capturedProps!.value).toBe('');
  });

  it('forwards the id prop to DatePicker', () => {
    render(<FrDatePicker value="2025-01-15" onChange={() => {}} id="test-date" />);
    expect(capturedProps!.id).toBe('test-date');
  });

  it('passes the custom placeholder when provided', () => {
    render(<FrDatePicker value="" onChange={() => {}} placeholder="DD/MM/YYYY" />);
    expect(capturedProps!.placeholder).toBe('DD/MM/YYYY');
  });

  it('names the field with the given aria label, else a translated default, and translates the calendar button', () => {
    const { rerender } = render(<FrDatePicker value="" onChange={() => {}} ariaLabel="Du" />);
    expect(capturedProps!['aria-label']).toBe('Du');
    expect((capturedProps as DatePickerProps & { buttonAriaLabel?: string }).buttonAriaLabel).toBe('Ouvrir le calendrier');
    rerender(<FrDatePicker value="" onChange={() => {}} />);
    expect(capturedProps!['aria-label']).toBe('Date');
  });

  it.each([['fr', 'jj/mm/aaaa'], ['en', 'dd/mm/yyyy']])(
    'in %s, the default placeholder is "%s"', async (lang, expected) => {
      await i18n.changeLanguage(lang);
      render(<FrDatePicker value="" onChange={() => {}} />);
      expect(capturedProps!.placeholder).toBe(expected);
      await i18n.changeLanguage('fr');
    });

  it.each([
    ['true when disabled', true, true],
    ['false by default', undefined, false],
  ])('passes isDisabled=%s', (_label, isDisabled, expected) => {
    render(<FrDatePicker value="" onChange={() => {}} isDisabled={isDisabled} />);
    expect(capturedProps!.isDisabled).toBe(expected);
  });

  it('calls onChange with the correct ISO string when PatternFly fires with a valid Date', () => {
    const handleChange = vi.fn();
    render(<FrDatePicker value="" onChange={handleChange} />);

    // Simulate PatternFly DatePicker calling its onChange with a valid Date
    const testDate = new Date(2025, 0, 15, 12, 0, 0); // Jan 15, 2025 at noon
    capturedProps!.onChange?.(new Event('change'), '15/01/2025', testDate);

    expect(handleChange).toHaveBeenCalledTimes(1);
    expect(handleChange).toHaveBeenCalledWith('2025-01-15');
  });

  it('calls onChange with "" when PatternFly fires with an empty string and no date', () => {
    const handleChange = vi.fn();
    render(<FrDatePicker value="2025-01-15" onChange={handleChange} />);

    capturedProps!.onChange?.(new Event('change'), '', undefined);

    expect(handleChange).toHaveBeenCalledTimes(1);
    expect(handleChange).toHaveBeenCalledWith('');
  });

  it('does not call onChange when PatternFly fires with an invalid Date', () => {
    const handleChange = vi.fn();
    render(<FrDatePicker value="" onChange={handleChange} />);

    const invalidDate = new Date('not-a-date');
    capturedProps!.onChange?.(new Event('change'), 'bad', invalidDate);

    expect(handleChange).not.toHaveBeenCalled();
  });

  it('portals the calendar popover into document.body', () => {
    render(<FrDatePicker value="" onChange={() => {}} />);
    expect(capturedProps!.appendTo!()).toBe(document.body);
  });

  it('onFocus handler on wrapper div is a no-op when no input child exists (DatePicker renders null)', () => {
    // The current mock renders null for DatePicker, so the wrapper div has no <input> child.
    // onFocus: const input = (e.currentTarget).querySelector('input') → null → if (input) skips.
    const { container } = render(<FrDatePicker value="" onChange={() => {}} />);
    const wrapperDiv = container.firstElementChild as HTMLElement;
    expect(wrapperDiv?.tagName).toBe('DIV');
    // Firing focus should call the onFocus handler. querySelector returns null → no crash.
    expect(() => fireEvent.focus(wrapperDiv)).not.toThrow();
  });

  it('onFocus handler calls input.select() when the input itself receives focus', () => {
    // Temporarily override capturedProps to make DatePicker return a real input
    // We use a different approach: render manually, inject an <input> child, then spy
    const { container } = render(<FrDatePicker value="2025-01-15" onChange={() => {}} />);
    const wrapperDiv = container.firstElementChild as HTMLElement;
    expect(wrapperDiv?.tagName).toBe('DIV');

    // Inject a real <input> child so querySelector('input') finds it
    const fakeInput = document.createElement('input');
    const selectSpy = vi.fn();
    fakeInput.select = selectSpy;
    wrapperDiv.appendChild(fakeInput);

    // Firing focus directly on the input (its event bubbles to the wrapper,
    // exactly like a real click/tab into the field) invokes the onFocus handler
    fireEvent.focus(fakeInput);

    // select() should have been called on the input that was actually focused
    expect(selectSpy).toHaveBeenCalledTimes(1);

    // Cleanup
    wrapperDiv.removeChild(fakeInput);
  });

  it('onFocus handler does NOT call input.select() when a different descendant receives focus', () => {
    // Regression test: React bubbles focus synthetically through the *component*
    // tree, not the real DOM — PatternFly's calendar popover is portaled to
    // document.body via appendTo, but is still a React child of DatePicker, so
    // any focus move inside it (e.g. PatternFly refocusing a day cell after
    // month navigation) used to bubble here and force-reselect the text input,
    // stealing focus back from the popover and crashing it in an infinite loop.
    const { container } = render(<FrDatePicker value="2025-01-15" onChange={() => {}} />);
    const wrapperDiv = container.firstElementChild as HTMLElement;

    const fakeInput = document.createElement('input');
    const selectSpy = vi.fn();
    fakeInput.select = selectSpy;
    wrapperDiv.appendChild(fakeInput);

    const otherDescendant = document.createElement('button');
    wrapperDiv.appendChild(otherDescendant);

    fireEvent.focus(otherDescendant);

    expect(selectSpy).not.toHaveBeenCalled();

    wrapperDiv.removeChild(fakeInput);
    wrapperDiv.removeChild(otherDescendant);
  });
});
