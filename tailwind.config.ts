import type { Config } from 'tailwindcss';

// The --xp-* tokens hold whole colours, so opacity goes through color-mix.
type ColorArgs = { opacityValue?: string };
const xpColor =
  (token: string, solidToken = token) =>
  ({ opacityValue }: ColorArgs) => {
    if (opacityValue === undefined) return `var(--xp-${solidToken})`;
    // Plain classes pass `var(--tw-bg-opacity, 1)`; `/20` passes a number.
    // From /50 up it is a fill that may carry white text (`hover:bg-xp-red/90`),
    // so it uses the solid shade; below that it is a tint of the text colour.
    const isFill = opacityValue.startsWith('var(') || Number(opacityValue) >= 0.5;
    const used = isFill ? solidToken : token;
    return `color-mix(in srgb, var(--xp-${used}) calc(${opacityValue} * 100%), transparent)`;
  };

const XP_TOKENS = [
  'bg',
  'surface',
  'surface-light',
  'popover',
  'selected',
  'field',
  'text',
  'text-muted',
  'text-secondary',
  'border',
  'border-light',
  'focus',
  'fill',
  'fill-hover',
  'blue',
  'blue-dark',
  'purple',
  'green',
  'red',
  'orange',
  'pink',
  'cyan',
  'yellow',
];
// Other names the components use for the same colours.
const XP_ALIASES = {
  accent: 'accent-text',
  primary: 'accent-text',
  error: 'red',
  muted: 'text-muted',
  hover: 'surface-light',
  'bg-hover': 'surface-light',
  'surface-secondary': 'surface-light',
};
const xpColors = Object.fromEntries([
  ...XP_TOKENS.map((t) => [`xp-${t}`, xpColor(t)]),
  ...Object.entries(XP_ALIASES).map(([name, t]) => [`xp-${name}`, xpColor(t)]),
]);

export default {
  darkMode: ['class'],
  content: ['./apps/client/index.html', './apps/client/src/**/*.{js,jsx,ts,tsx}'],
  theme: {
    extend: {
      // Accent: solid backgrounds carry white text, tints and text do not.
      backgroundColor: {
        'xp-blue': xpColor('accent-text', 'fill'),
        'xp-accent': xpColor('accent-text', 'fill'),
        'xp-primary': xpColor('accent-text', 'fill'),
        'xp-blue-dark': xpColor('fill-hover'),
        'xp-purple': xpColor('purple', 'fill-alt'),
        // Meaning colours: solid backgrounds get a shade that holds white text.
        'xp-red': xpColor('red', 'red-fill'),
        'xp-error': xpColor('red', 'red-fill'),
        'xp-green': xpColor('green', 'green-fill'),
        'xp-orange': xpColor('orange', 'orange-fill'),
        'xp-yellow': xpColor('yellow', 'yellow-fill'),
      },
      textColor: {
        'xp-blue': xpColor('accent-text'),
        'xp-blue-dark': xpColor('accent-text'),
      },
      // Small text for everything but the main lines, which are "sm" (14px).
      fontSize: {
        '2xs': ['0.75rem', '1rem'],
        xs: ['0.8125rem', '1.125rem'],
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
      colors: {
        ...xpColors,
        background: 'var(--background)',
        foreground: 'var(--foreground)',
        card: {
          DEFAULT: 'var(--card)',
          foreground: 'var(--card-foreground)',
        },
        popover: {
          DEFAULT: 'var(--popover)',
          foreground: 'var(--popover-foreground)',
        },
        primary: {
          DEFAULT: 'var(--primary)',
          foreground: 'var(--primary-foreground)',
        },
        secondary: {
          DEFAULT: 'var(--secondary)',
          foreground: 'var(--secondary-foreground)',
        },
        muted: {
          DEFAULT: 'var(--muted)',
          foreground: 'var(--muted-foreground)',
        },
        accent: {
          DEFAULT: 'var(--accent)',
          foreground: 'var(--accent-foreground)',
        },
        destructive: {
          DEFAULT: 'var(--destructive)',
          foreground: 'var(--destructive-foreground)',
        },
        border: 'var(--border)',
        input: 'var(--input)',
        ring: 'var(--ring)',
        chart: {
          '1': 'var(--chart-1)',
          '2': 'var(--chart-2)',
          '3': 'var(--chart-3)',
          '4': 'var(--chart-4)',
          '5': 'var(--chart-5)',
        },
        sidebar: {
          DEFAULT: 'var(--sidebar-background)',
          foreground: 'var(--sidebar-foreground)',
          primary: 'var(--sidebar-primary)',
          'primary-foreground': 'var(--sidebar-primary-foreground)',
          accent: 'var(--sidebar-accent)',
          'accent-foreground': 'var(--sidebar-accent-foreground)',
          border: 'var(--sidebar-border)',
          ring: 'var(--sidebar-ring)',
        },
      },
      keyframes: {
        'accordion-down': {
          from: {
            height: '0',
          },
          to: {
            height: 'var(--radix-accordion-content-height)',
          },
        },
        'accordion-up': {
          from: {
            height: 'var(--radix-accordion-content-height)',
          },
          to: {
            height: '0',
          },
        },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
      },
    },
  },
  plugins: [require('tailwindcss-animate'), require('@tailwindcss/typography')],
} satisfies Config;
