import axios from 'axios';

const api = axios.create({
  baseURL: '/api',
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('auditflow_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  // When sending FormData, delete Content-Type so browser sets multipart boundary automatically
  if (config.data instanceof FormData) {
    delete config.headers['Content-Type'];
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    // The account still has its default password: the server only allows the reset page
    if (error.response?.status === 403 && error.response?.data?.code === 'PASSWORD_CHANGE_REQUIRED') {
      if (window.location.pathname !== '/reset-password' && window.location.pathname !== '/login') {
        window.location.href = '/reset-password';
      }
      return Promise.reject(error);
    }
    // A wrong password on the sign-in page is a 401 too: that one is shown by the form
    if (error.response?.status === 401 || (error.response?.status === 403 && error.response?.data?.code === 'SESSION_INVALID')) {
      localStorage.removeItem('auditflow_token');
      localStorage.removeItem('auditflow_user');
      if (window.location.pathname !== '/login') {
        const target = window.location.pathname + window.location.search;
        if (target !== '/' && target !== '/dashboard') {
          sessionStorage.setItem('auditflow_redirect_after_login', target);
        }
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

export default api;
