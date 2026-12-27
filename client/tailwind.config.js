/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        vazir: ['Vazirmatn', 'system-ui', 'sans-serif'],
        latin: ['Inter', 'system-ui', 'sans-serif'],
      },
      colors: {
        primary: {
          50: '#edf9f8',
          100: '#d5f1ee',
          200: '#afe2dd',
          300: '#7bcac3',
          400: '#45aaa3',
          500: '#238d87',
          600: '#0d766f',
          700: '#0e5f5a',
          800: '#104c49',
          900: '#103f3d',
        },
        ink: '#172e40',
        lapis: '#234960',
        porcelain: '#fdfcf8',
        saffron: '#f6c362',
        berry: '#963641',
        sand: '#eee4d4',
      },
    },
  },
  plugins: [],
};
