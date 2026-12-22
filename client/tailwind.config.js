/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'Segoe UI', 'system-ui', '-apple-system', 'Roboto', 'sans-serif'],
      },
      fontSize: {
        // The app's working size: 13px reads comfortably in dense tables
        xs: ['0.8125rem', { lineHeight: '1.2rem' }],
      },
      colors: {
        audit: {
          50: '#f0f7ff',
          100: '#e0effe',
          200: '#bae0fd',
          300: '#7cc8fb',
          400: '#36abf7',
          500: '#0c8fe9',
          600: '#0171c7',
          700: '#025ba1',
          800: '#064d85',
          900: '#0b416e',
          950: '#072a49',
        },
        navy: {
          800: '#0f172a',
          900: '#0b1120',
          950: '#050811',
        }
      }
    },
  },
  plugins: [],
}
