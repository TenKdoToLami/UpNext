/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './app/templates/**/*.html',
    './app/static/js/**/*.js',
    '!./app/static/js/lucide.min.js'
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        zinc: {
          850: '#1f1f22',
          900: '#18181b',
          950: '#09090b'
        }
      },
      spacing: {
        4.5: '1.125rem'
      },
      fontFamily: {
        sans: [
          'Inter',
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          'Segoe UI',
          'Roboto',
          'sans-serif'
        ],
        heading: [
          'Outfit',
          'Inter',
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          'Segoe UI',
          'sans-serif'
        ]
      }
    }
  },
  safelist: [
    {
      pattern:
        /^bg-(indigo|violet|fuchsia|pink|emerald|teal|cyan|sky|blue|amber|orange|red|zinc)-(50|100)$/
    },
    {
      pattern:
        /^bg-(indigo|violet|fuchsia|pink|emerald|teal|cyan|sky|blue|amber|orange|red|zinc)-500\/10$/,
      variants: ['dark']
    },
    {
      pattern:
        /^bg-(indigo|violet|fuchsia|pink|emerald|teal|cyan|sky|blue|amber|orange|red|zinc)-600$/,
      variants: ['peer-checked']
    },
    {
      pattern:
        /^text-(indigo|violet|fuchsia|pink|emerald|teal|cyan|sky|blue|amber|orange|red|zinc)-(100|400|500|600)$/,
      variants: ['dark']
    },
    {
      pattern:
        /^border-(indigo|violet|fuchsia|pink|emerald|teal|cyan|sky|blue|amber|orange|red|zinc)-300$/
    },
    {
      pattern:
        /^border-(indigo|violet|fuchsia|pink|emerald|teal|cyan|sky|blue|amber|orange|red|zinc)-500\/30$/,
      variants: ['dark']
    },
    {
      pattern:
        /^ring-(indigo|violet|fuchsia|pink|emerald|teal|cyan|sky|blue|amber|orange|red|zinc)-500\/20$/
    },
    {
      pattern:
        /^ring-(indigo|violet|fuchsia|pink|emerald|teal|cyan|sky|blue|amber|orange|red|zinc)-(300|800)$/,
      variants: ['peer-focus', 'dark:peer-focus']
    },
    {
      pattern:
        /^(from|to)-(indigo|violet|fuchsia|pink|emerald|teal|cyan|sky|blue|amber|orange|red|zinc)-500\/10$/
    },
    '2xl:grid-cols-5',
    '2xl:grid-cols-6'
  ],
  plugins: []
};
