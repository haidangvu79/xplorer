import { afterEach, describe, expect, it } from 'vitest';
import { act, render } from '@testing-library/react';
import { FileTypeIcon } from '@/components/ui/FileTypeIcon';

const root = document.documentElement;
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

describe('FileTypeIcon', () => {
  afterEach(() => root.classList.remove('color-icons', 'theme-glass'));

  it('changes between outlines and colours while it is on screen', async () => {
    const { container } = render(<FileTypeIcon type="pdf" />);
    expect(container.querySelector('text')).toBeNull();

    root.classList.add('color-icons');
    await settle();
    expect(container.querySelector('text')?.textContent).toBe('PDF');

    root.classList.remove('color-icons');
    await settle();
    expect(container.querySelector('text')).toBeNull();
  });

  it('gives a folder the colour the user picked, with colours or without', async () => {
    const { container } = render(<FileTypeIcon type="folder" tint="#ef4444" />);
    expect(container.firstElementChild).toHaveStyle({ color: '#ef4444' });
    root.classList.add('theme-glass');
    await settle();
    expect(container.firstElementChild).toHaveStyle({ color: '#ef4444' });
  });
});
