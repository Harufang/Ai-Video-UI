import React from 'react';
import ParameterControls from './ParameterControls';
import ImageOutput from './ImageOutput';

const WorkflowBuilder: React.FC = () => {
    const [parameters, setParameters] = React.useState({});
    const [imageResponse, setImageResponse] = React.useState(null);

    const handleParameterChange = (newParameters: any) => {
        setParameters(newParameters);
    };

    const handleGenerateImage = async () => {
        // Call the ComfyUI API to generate an image based on parameters
        const response = await fetch('/api/generate-image', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(parameters),
        });
        const data = await response.json();
        setImageResponse(data);
    };

    return (
        <div>
            <h1>Workflow Builder</h1>
            <ParameterControls onChange={handleParameterChange} />
            <button onClick={handleGenerateImage}>Generate Image</button>
            {imageResponse && <ImageOutput imageData={imageResponse} />}
        </div>
    );
};

export default WorkflowBuilder;