/// <reference types="astro/client" />

interface Window {
  adminAPI: {
    baseURL: string;
    getToken(): string | null;
    setToken(token: string): void;
    clearToken(): void;
    isAuthenticated(): Promise<boolean>;
    fetch(endpoint: string, options?: RequestInit): Promise<Response>;
    logout(): Promise<void>;
  };
  adminSelect?: {
    getValue(id: string): string;
    setValue(id: string, value: string, emit?: boolean): void;
    setOptions(id: string, options: Array<{ value: string; label: string }>, selectedValue?: string): string;
  };
}
