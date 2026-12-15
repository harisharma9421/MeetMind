import axios from 'axios';

export const api = axios.create({ baseURL: import.meta.env.VITE_API_URL || 'http://localhost:5000/api' });
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('meetmind_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});
api.interceptors.response.use((response) => response, (error) => {
  if (error.response?.status === 401) {
    localStorage.removeItem('meetmind_token');
    localStorage.removeItem('meetmind_user');
    window.dispatchEvent(new Event('meetmind:logout'));
  }
  return Promise.reject(error);
});

export function messageOf(error) { return error.response?.data?.error || error.response?.data?.message || error.response?.data?.detail || error.message || 'Something went wrong.'; }
