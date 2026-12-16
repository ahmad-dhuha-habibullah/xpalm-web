/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx,ts,tsx}'],
  theme: {
    extend: {
      colors: {
        forest: {
          50: '#f1f8ef',
          100: '#dcefd8',
          200: '#bbdfb5',
          600: '#2d7a22',
          700: '#1d5415',
          800: '#164210',
          900: '#10310c'
        },
        ffb: {
          50: '#fff7ed',
          100: '#ffedd5',
          500: '#f97316',
          600: '#ea580c',
          700: '#c2410c'
        },
        workstation: {
          bg: '#e4e8e2',
          panel: '#f3f5f1',
          toolbar: '#dce1d9',
          border: '#b8c0b4',
          recessed: '#d4d9d1'
        }
      },
      fontFamily: {
        sans: ['"Segoe UI"', '"Segoe UI Variable"', '"Segoe WP"'],
        mono: ['"Segoe UI Mono"'],
        icon: ['"Segoe Fluent Icons"', '"Segoe MDL2 Assets"', '"Segoe UI Symbol"']
      }
    }
  },
  plugins: []
};
