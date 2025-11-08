import React, { useState } from 'react';
import { VideoGenerationResponse } from '../types';

interface VideoOutputProps {
    videoData?: VideoGenerationResponse;
    videoUrl?: string; // For backwards compatibility
}

const VideoOutput: React.FC<VideoOutputProps> = ({ videoData, videoUrl }) => {
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const displayUrl = videoData?.video_url || videoUrl;
    const thumbnailUrl = videoData?.thumbnail_url;
    const metadata = videoData?.metadata;

    const handleVideoLoad = () => {
        setIsLoading(false);
        setError(null);
    };

    const handleVideoError = () => {
        setIsLoading(false);
        setError('Failed to load video');
    };

    const handleVideoLoadStart = () => {
        setIsLoading(true);
        setError(null);
    };

    if (!displayUrl) {
        return (
            <div style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                minHeight: '300px',
                border: '2px dashed #ccc',
                borderRadius: '8px',
                color: '#666',
                backgroundColor: '#f9f9f9'
            }}>
                <div style={{ fontSize: '48px', marginBottom: '16px' }}>🎬</div>
                <p style={{ fontSize: '18px', margin: 0 }}>No video generated yet.</p>
                <p style={{ fontSize: '14px', margin: '8px 0 0 0', color: '#999' }}>
                    Use the controls above to generate your first video!
                </p>
            </div>
        );
    }

    return (
        <div style={{ width: '100%' }}>
            <div style={{
                background: 'white',
                borderRadius: '12px',
                padding: '20px',
                boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
                border: '1px solid #e0e0e0'
            }}>
                <h3 style={{ margin: '0 0 16px 0', color: '#333' }}>Generated Video</h3>
                
                {isLoading && (
                    <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '20px',
                        color: '#666'
                    }}>
                        <div style={{ marginRight: '10px' }}>Loading video...</div>
                        <div style={{
                            width: '20px',
                            height: '20px',
                            border: '2px solid #f3f3f3',
                            borderTop: '2px solid #007bff',
                            borderRadius: '50%',
                            animation: 'spin 1s linear infinite'
                        }} />
                    </div>
                )}

                {error && (
                    <div style={{
                        background: '#ffebee',
                        color: '#c62828',
                        padding: '12px',
                        borderRadius: '4px',
                        marginBottom: '16px'
                    }}>
                        {error}
                    </div>
                )}

                <div style={{ position: 'relative' }}>
                    <video
                        src={displayUrl}
                        controls
                        autoPlay
                        loop
                        muted
                        poster={thumbnailUrl}
                        onLoadStart={handleVideoLoadStart}
                        onLoadedData={handleVideoLoad}
                        onError={handleVideoError}
                        style={{
                            width: '100%',
                            maxWidth: '100%',
                            height: 'auto',
                            borderRadius: '8px',
                            backgroundColor: '#000',
                            display: isLoading ? 'none' : 'block'
                        }}
                    >
                        Your browser does not support the video tag.
                    </video>
                </div>

                {metadata && (
                    <div style={{
                        marginTop: '16px',
                        padding: '12px',
                        backgroundColor: '#f8f9fa',
                        borderRadius: '6px',
                        fontSize: '14px'
                    }}>
                        <h4 style={{ margin: '0 0 8px 0', color: '#495057' }}>Video Details</h4>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '8px' }}>
                            <div><strong>Dimensions:</strong> {metadata.width} × {metadata.height}</div>
                            <div><strong>Frames:</strong> {metadata.frames}</div>
                            <div><strong>FPS:</strong> {metadata.fps}</div>
                            <div><strong>Seed:</strong> {metadata.seed}</div>
                        </div>
                        {metadata.prompt && (
                            <div style={{ marginTop: '8px' }}>
                                <strong>Prompt:</strong> 
                                <div style={{ 
                                    marginTop: '4px', 
                                    padding: '8px', 
                                    backgroundColor: 'white', 
                                    borderRadius: '4px',
                                    fontStyle: 'italic',
                                    border: '1px solid #dee2e6'
                                }}>
                                    {metadata.prompt}
                                </div>
                            </div>
                        )}
                    </div>
                )}

                <div style={{
                    marginTop: '16px',
                    display: 'flex',
                    gap: '12px',
                    flexWrap: 'wrap'
                }}>
                    <a
                        href={displayUrl}
                        download="generated-video.mp4"
                        style={{
                            padding: '8px 16px',
                            backgroundColor: '#007bff',
                            color: 'white',
                            textDecoration: 'none',
                            borderRadius: '4px',
                            fontSize: '14px',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px'
                        }}
                    >
                        ⬇️ Download Video
                    </a>
                    
                    <button
                        onClick={() => navigator.clipboard.writeText(displayUrl)}
                        style={{
                            padding: '8px 16px',
                            backgroundColor: '#28a745',
                            color: 'white',
                            border: 'none',
                            borderRadius: '4px',
                            fontSize: '14px',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px'
                        }}
                    >
                        📋 Copy URL
                    </button>
                </div>
            </div>
        </div>
    );
};

// Keep the old name for backwards compatibility
export default VideoOutput;
export { VideoOutput as ImageOutput };