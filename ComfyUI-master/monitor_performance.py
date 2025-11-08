"""
Video Generation Performance Monitor
Tracks VRAM usage, timing, and performance metrics during generation

Usage:
    python monitor_performance.py --duration 300

This script monitors ComfyUI performance in real-time and provides detailed metrics.
"""

import torch
import time
import psutil
import GPUtil
import argparse
import json
from datetime import datetime
from pathlib import Path

class PerformanceMonitor:
    """
    Real-time performance monitoring for video generation
    """
    
    def __init__(self, log_file: str = "performance_log.json"):
        self.log_file = log_file
        self.metrics = []
        self.start_time = None
        self.peak_vram = 0
        self.peak_system_ram = 0
        
    def start(self):
        """Start monitoring"""
        self.start_time = time.time()
        print("="*80)
        print("🔍 ComfyUI Performance Monitor")
        print("="*80)
        print()
        
        # GPU info
        if torch.cuda.is_available():
            for i in range(torch.cuda.device_count()):
                gpu = torch.cuda.get_device_properties(i)
                total_vram = gpu.total_memory / 1024**3
                print(f"GPU {i}: {gpu.name}")
                print(f"  Total VRAM: {total_vram:.2f} GB")
                print(f"  Compute Capability: {gpu.major}.{gpu.minor}")
                print()
        
        # CPU info
        print(f"CPU: {psutil.cpu_count(logical=False)} cores ({psutil.cpu_count(logical=True)} threads)")
        print(f"System RAM: {psutil.virtual_memory().total / 1024**3:.2f} GB")
        print()
        print("="*80)
        print()
        
    def sample(self):
        """Take a performance sample"""
        if not self.start_time:
            return
        
        sample = {
            "timestamp": time.time() - self.start_time,
            "datetime": datetime.now().isoformat()
        }
        
        # GPU metrics
        if torch.cuda.is_available():
            gpu_metrics = []
            for i in range(torch.cuda.device_count()):
                vram_allocated = torch.cuda.memory_allocated(i) / 1024**3
                vram_reserved = torch.cuda.memory_reserved(i) / 1024**3
                vram_total = torch.cuda.get_device_properties(i).total_memory / 1024**3
                
                gpu_metrics.append({
                    "index": i,
                    "vram_allocated_gb": vram_allocated,
                    "vram_reserved_gb": vram_reserved,
                    "vram_total_gb": vram_total,
                    "vram_utilization": vram_allocated / vram_total * 100
                })
                
                # Track peaks
                self.peak_vram = max(self.peak_vram, vram_allocated)
            
            sample["gpu"] = gpu_metrics
            
            # GPU utilization (requires GPUtil)
            try:
                gpus = GPUtil.getGPUs()
                for i, gpu in enumerate(gpus):
                    if i < len(gpu_metrics):
                        gpu_metrics[i]["gpu_utilization"] = gpu.load * 100
                        gpu_metrics[i]["temperature"] = gpu.temperature
            except Exception:
                pass
        
        # System metrics
        cpu_percent = psutil.cpu_percent(interval=0.1)
        ram = psutil.virtual_memory()
        ram_used_gb = ram.used / 1024**3
        self.peak_system_ram = max(self.peak_system_ram, ram_used_gb)
        
        sample["system"] = {
            "cpu_percent": cpu_percent,
            "ram_used_gb": ram_used_gb,
            "ram_percent": ram.percent
        }
        
        self.metrics.append(sample)
        return sample
    
    def display_current(self, sample=None):
        """Display current metrics"""
        if sample is None:
            sample = self.sample()
        
        if not sample:
            return
        
        elapsed = sample["timestamp"]
        
        print(f"\r[{elapsed:6.1f}s] ", end="")
        
        if "gpu" in sample:
            for gpu in sample["gpu"]:
                vram = gpu["vram_allocated_gb"]
                vram_util = gpu["vram_utilization"]
                print(f"GPU{gpu['index']}: {vram:.1f}GB ({vram_util:.0f}%) ", end="")
                
                if "gpu_utilization" in gpu:
                    gpu_util = gpu["gpu_utilization"]
                    print(f"[{gpu_util:.0f}%] ", end="")
        
        sys = sample["system"]
        print(f"| CPU: {sys['cpu_percent']:.0f}% | RAM: {sys['ram_used_gb']:.1f}GB ", end="")
        print("", end="", flush=True)
    
    def stop(self):
        """Stop monitoring and generate report"""
        if not self.start_time:
            return
        
        total_time = time.time() - self.start_time
        
        print()
        print()
        print("="*80)
        print("📊 Performance Report")
        print("="*80)
        print()
        print(f"Total monitoring time: {total_time:.1f}s")
        print(f"Samples collected: {len(self.metrics)}")
        print()
        
        if self.metrics and "gpu" in self.metrics[0]:
            print("GPU Metrics:")
            print(f"  Peak VRAM: {self.peak_vram:.2f} GB")
            
            # Average VRAM during active period (skip low usage at start/end)
            active_samples = [s for s in self.metrics 
                            if s["gpu"][0]["vram_allocated_gb"] > 1.0]
            if active_samples:
                avg_vram = sum(s["gpu"][0]["vram_allocated_gb"] 
                             for s in active_samples) / len(active_samples)
                print(f"  Average VRAM (active): {avg_vram:.2f} GB")
            
            # GPU utilization
            gpu_utils = [s["gpu"][0].get("gpu_utilization", 0) 
                        for s in self.metrics 
                        if "gpu_utilization" in s["gpu"][0]]
            if gpu_utils:
                avg_gpu_util = sum(gpu_utils) / len(gpu_utils)
                max_gpu_util = max(gpu_utils)
                print(f"  Average GPU utilization: {avg_gpu_util:.1f}%")
                print(f"  Peak GPU utilization: {max_gpu_util:.1f}%")
            
            print()
        
        print("System Metrics:")
        print(f"  Peak RAM: {self.peak_system_ram:.2f} GB")
        
        cpu_percs = [s["system"]["cpu_percent"] for s in self.metrics]
        if cpu_percs:
            avg_cpu = sum(cpu_percs) / len(cpu_percs)
            max_cpu = max(cpu_percs)
            print(f"  Average CPU: {avg_cpu:.1f}%")
            print(f"  Peak CPU: {max_cpu:.1f}%")
        
        print()
        print("="*80)
        
        # Save to file
        self.save_log()
    
    def save_log(self):
        """Save metrics to JSON file"""
        data = {
            "start_time": datetime.fromtimestamp(self.start_time).isoformat(),
            "duration": time.time() - self.start_time,
            "peak_vram_gb": self.peak_vram,
            "peak_ram_gb": self.peak_system_ram,
            "samples": self.metrics
        }
        
        with open(self.log_file, 'w') as f:
            json.dump(data, f, indent=2)
        
        print(f"📁 Detailed log saved to: {self.log_file}")
        print()
    
    def analyze_phases(self):
        """
        Analyze different phases of generation
        """
        if not self.metrics:
            return
        
        print("="*80)
        print("🔬 Phase Analysis")
        print("="*80)
        print()
        
        # Detect phases by VRAM usage patterns
        vram_values = [s["gpu"][0]["vram_allocated_gb"] for s in self.metrics 
                      if "gpu" in s]
        
        if not vram_values:
            return
        
        max_vram = max(vram_values)
        
        # Find phase transitions (VRAM changes > 2GB)
        phases = []
        current_phase_start = 0
        
        for i in range(1, len(vram_values)):
            diff = abs(vram_values[i] - vram_values[i-1])
            if diff > 2.0:  # Phase transition
                phases.append({
                    "start": current_phase_start,
                    "end": i,
                    "avg_vram": sum(vram_values[current_phase_start:i]) / (i - current_phase_start),
                    "duration": self.metrics[i]["timestamp"] - self.metrics[current_phase_start]["timestamp"]
                })
                current_phase_start = i
        
        # Last phase
        if current_phase_start < len(vram_values):
            phases.append({
                "start": current_phase_start,
                "end": len(vram_values),
                "avg_vram": sum(vram_values[current_phase_start:]) / (len(vram_values) - current_phase_start),
                "duration": self.metrics[-1]["timestamp"] - self.metrics[current_phase_start]["timestamp"]
            })
        
        # Display phases
        for i, phase in enumerate(phases):
            print(f"Phase {i+1}: {phase['duration']:.1f}s @ {phase['avg_vram']:.1f} GB VRAM")
            
            # Guess what phase it is
            if phase['avg_vram'] < 5:
                print("  → Likely: Idle/Loading")
            elif phase['avg_vram'] > max_vram * 0.8:
                print("  → Likely: Sampling (high VRAM)")
            elif phase['avg_vram'] > max_vram * 0.5:
                print("  → Likely: VAE decode or processing")
            else:
                print("  → Likely: Model loading or finishing")
        
        print()


def main():
    parser = argparse.ArgumentParser(description="Monitor ComfyUI performance")
    parser.add_argument("--duration", type=int, default=300,
                       help="Monitoring duration in seconds (default: 300)")
    parser.add_argument("--interval", type=float, default=1.0,
                       help="Sampling interval in seconds (default: 1.0)")
    parser.add_argument("--output", type=str, default="performance_log.json",
                       help="Output log file (default: performance_log.json)")
    args = parser.parse_args()
    
    monitor = PerformanceMonitor(log_file=args.output)
    monitor.start()
    
    try:
        print(f"⏱️  Monitoring for {args.duration}s (Ctrl+C to stop early)")
        print(f"📊 Sampling every {args.interval}s")
        print()
        
        start = time.time()
        while time.time() - start < args.duration:
            monitor.display_current()
            time.sleep(args.interval)
    
    except KeyboardInterrupt:
        print("\n\n⚠️  Monitoring interrupted by user")
    
    finally:
        monitor.stop()
        monitor.analyze_phases()


if __name__ == "__main__":
    main()
