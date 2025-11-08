// Re-export shared types
export * from '../../../shared/types/api';

export interface Parameter {
    name: string;
    value: string | number | boolean;
}

export interface ImageResponse {
    url: string;
    width: number;
    height: number;
    generatedAt: string;
}