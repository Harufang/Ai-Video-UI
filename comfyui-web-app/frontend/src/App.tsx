import React, { useState } from 'react';
import ParameterControls from './components/ParameterControls';
import Image2VideoControls from './components/Image2VideoControls';
import VideoOutput from './components/ImageOutput';
import { VideoGenerationResponse } from './types';

type TabType = 'text2video' | 'image2video';

const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabType>('text2video');
  const [generatedVideo, setGeneratedVideo] = useState<VideoGenerationResponse | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);

  const handleVideoGenerated = (videoData: VideoGenerationResponse) => {
    setGeneratedVideo(videoData);
    setIsGenerating(false);
  };

  const handleGenerationStart = () => {
    setIsGenerating(true);
  };

  return (
    <div style={{
      minHeight: '100vh',
      backgroundColor: '#f5f5f5',
      padding: '20px'
    }}>
      <div style={{
        maxWidth: '1200px',
        margin: '0 auto'
      }}>
        {/* Header */}
        <header style={{
          textAlign: 'center',
          marginBottom: '40px',
          padding: '20px',
          backgroundColor: 'white',
          borderRadius: '12px',
          boxShadow: '0 2px 8px rgba(0,0,0,0.1)'
        }}>
          <h1 style={{
            margin: '0 0 10px 0',
            color: '#333',
            fontSize: '2.5rem'
          }}>
            🎬 ComfyUI Video Studio
          </h1>
          <p style={{
            margin: 0,
            color: '#666',
            fontSize: '1.1rem'
          }}>
            Generate AI videos from text descriptions using ComfyUI
          </p>
          
          {/* Tab Navigation */}
          <div style={{
            marginTop: '20px',
            display: 'flex',
            justifyContent: 'center',
            gap: '10px'
          }}>
            <button
              onClick={() => setActiveTab('text2video')}
              style={{
                padding: '12px 30px',
                fontSize: '1rem',
                fontWeight: '600',
                border: 'none',
                borderRadius: '8px',
                cursor: 'pointer',
                backgroundColor: activeTab === 'text2video' ? '#007bff' : '#e9ecef',
                color: activeTab === 'text2video' ? 'white' : '#666',
                transition: 'all 0.2s ease',
                boxShadow: activeTab === 'text2video' ? '0 2px 4px rgba(0,123,255,0.3)' : 'none'
              }}
            >
              📝 Text2Video
            </button>
            <button
              onClick={() => setActiveTab('image2video')}
              style={{
                padding: '12px 30px',
                fontSize: '1rem',
                fontWeight: '600',
                border: 'none',
                borderRadius: '8px',
                cursor: 'pointer',
                backgroundColor: activeTab === 'image2video' ? '#007bff' : '#e9ecef',
                color: activeTab === 'image2video' ? 'white' : '#666',
                transition: 'all 0.2s ease',
                boxShadow: activeTab === 'image2video' ? '0 2px 4px rgba(0,123,255,0.3)' : 'none'
              }}
            >
              🖼️ Image2Video
            </button>
          </div>
        </header>

        {/* Main Content */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: isGenerating || generatedVideo ? '1fr 1fr' : '1fr',
          gap: '30px',
          alignItems: 'start'
        }}>
          {/* Controls Panel */}
          <div style={{
            backgroundColor: 'white',
            borderRadius: '12px',
            padding: '20px',
            boxShadow: '0 2px 8px rgba(0,0,0,0.1)'
          }}>
            {activeTab === 'text2video' ? (
              <ParameterControls 
                onVideoGenerated={(videoUrl) => {
                  // For backwards compatibility, create a VideoGenerationResponse object
                  const videoData: VideoGenerationResponse = {
                    video_url: videoUrl,
                    thumbnail_url: '',
                    generation_time: 0,
                    metadata: {
                      prompt: '',
                      seed: 0,
                      width: 512,
                      height: 512,
                      frames: 16,
                      fps: 8
                    }
                  };
                  handleVideoGenerated(videoData);
                }}
              />
            ) : (
              <Image2VideoControls 
                onVideoGenerated={(videoUrl) => {
                  const videoData: VideoGenerationResponse = {
                    video_url: videoUrl,
                    thumbnail_url: '',
                    generation_time: 0,
                    metadata: {
                      prompt: '',
                      seed: 0,
                      width: 512,
                      height: 512,
                      frames: 16,
                      fps: 8
                    }
                  };
                  handleVideoGenerated(videoData);
                }}
              />
            )}
          </div>

          {/* Output Panel */}
          {(isGenerating || generatedVideo) && (
            <div style={{
              backgroundColor: 'white',
              borderRadius: '12px',
              padding: '20px',
              boxShadow: '0 2px 8px rgba(0,0,0,0.1)'
            }}>
              {isGenerating ? (
                <div style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minHeight: '300px',
                  color: '#666'
                }}>
                  <div style={{
                    width: '60px',
                    height: '60px',
                    border: '4px solid #f3f3f3',
                    borderTop: '4px solid #007bff',
                    borderRadius: '50%',
                    animation: 'spin 1s linear infinite',
                    marginBottom: '20px'
                  }} />
                  <h3 style={{ margin: '0 0 10px 0' }}>Generating Video...</h3>
                  <p style={{ margin: 0, textAlign: 'center' }}>
                    This may take a few minutes depending on the complexity and length of your video.
                  </p>
                </div>
              ) : (
                <VideoOutput videoData={generatedVideo || undefined} />
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <footer style={{
          textAlign: 'center',
          marginTop: '40px',
          padding: '20px',
          color: '#666',
          fontSize: '14px'
        }}>
          <p style={{ margin: 0 }}>
            Powered by ComfyUI • Built with React and TypeScript
          </p>
        </footer>
      </div>

      {/* Global Styles */}
      <style dangerouslySetInnerHTML={{
        __html: `
          @keyframes spin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
          }
          
          body {
            margin: 0;
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', 'Oxygen',
              'Ubuntu', 'Cantarell', 'Fira Sans', 'Droid Sans', 'Helvetica Neue',
              sans-serif;
            -webkit-font-smoothing: antialiased;
            -moz-osx-font-smoothing: grayscale;
          }
          
          * {
            box-sizing: border-box;
          }
        `
      }} />
    </div>
  );
};

export default App;