import { appendFileSync, existsSync, mkdirSync } from 'fs';
import path from 'path';

/**
 * Enhanced logger that writes to both console and a persistent log file
 * This ensures that diagnostic logs are never lost and can be reviewed after generation
 */
class Logger {
    private logFilePath: string;
    private logDir: string;

    constructor() {
        // Create logs directory in the backend folder (not in dist/)
        // When running from dist/backend/src/utils/logger.js, go up to project root
        // __dirname will be: dist/backend/src/utils
        // We need to go: dist/backend/src/utils -> dist/backend/src -> dist/backend -> dist -> backend/logs
        // But it's simpler to use process.cwd() which is always the backend folder
        this.logDir = path.join(process.cwd(), 'logs');
        if (!existsSync(this.logDir)) {
            mkdirSync(this.logDir, { recursive: true });
        }

        // Create a new log file for this session with timestamp
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        this.logFilePath = path.join(this.logDir, `comfyui-backend-${timestamp}.log`);
        
        // Write session start marker
        this.writeToFile(`\n${'='.repeat(80)}\n`);
        this.writeToFile(`ComfyUI Backend Session Started: ${new Date().toISOString()}\n`);
        this.writeToFile(`${'='.repeat(80)}\n\n`);
    }

    private writeToFile(message: string) {
        try {
            appendFileSync(this.logFilePath, message);
        } catch (error) {
            // If file logging fails, don't crash - just log to console
            console.error('[Logger] Failed to write to log file:', error);
        }
    }

    private formatMessage(level: string, ...args: any[]): string {
        const timestamp = new Date().toISOString();
        const message = args.map(arg => 
            typeof arg === 'object' ? JSON.stringify(arg, null, 2) : String(arg)
        ).join(' ');
        return `[${timestamp}] [${level}] ${message}\n`;
    }

    log(...args: any[]) {
        const message = this.formatMessage('INFO', ...args);
        console.log(...args);
        this.writeToFile(message);
    }

    info(...args: any[]) {
        this.log(...args);
    }

    warn(...args: any[]) {
        const message = this.formatMessage('WARN', ...args);
        console.warn(...args);
        this.writeToFile(message);
    }

    error(...args: any[]) {
        const message = this.formatMessage('ERROR', ...args);
        console.error(...args);
        this.writeToFile(message);
    }

    debug(...args: any[]) {
        const message = this.formatMessage('DEBUG', ...args);
        console.log(...args);
        this.writeToFile(message);
    }

    /**
     * Special method for generation session logs - adds extra visual separator
     */
    generation(...args: any[]) {
        const separator = `\n${'═'.repeat(80)}\n`;
        this.writeToFile(separator);
        this.log(...args);
        this.writeToFile(separator);
    }

    /**
     * Get the current log file path for user reference
     */
    getLogFilePath(): string {
        return this.logFilePath;
    }
}

// Export a singleton instance
export const logger = new Logger();

// Also export the class for testing
export { Logger };
