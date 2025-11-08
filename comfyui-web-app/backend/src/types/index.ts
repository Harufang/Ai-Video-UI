export type Parameter = {
    name: string;
    value: string | number | boolean;
    type: 'string' | 'number' | 'boolean';
};

export type ImageResponse = {
    imageUrl: string;
    generatedAt: Date;
    parameters: Parameter[];
};

export type ApiResponse<T> = {
    success: boolean;
    data: T;
    message?: string;
};