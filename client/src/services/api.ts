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
    if (error.response?.status === 401) {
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
