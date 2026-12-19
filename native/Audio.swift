import AVFoundation
import CoreAudio
import Foundation

// Each line contains a status or a block of mono 16 kHz PCM. Never write audio to disk.
func send(_ line: String) {
    FileHandle.standardOutput.write(Data((line + "\n").utf8))
}

func address(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal,
                               mElement: kAudioObjectPropertyElementMain)
}

func activeInputs() -> [String]? {
    let system = AudioObjectID(kAudioObjectSystemObject)
    var list = address(kAudioHardwarePropertyProcessObjectList)
    var bytes: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(system, &list, 0, nil, &bytes) == noErr else { return nil }
    var ids = [AudioObjectID](repeating: 0, count: Int(bytes) / 4)
    if ids.isEmpty { return [] }
    guard AudioObjectGetPropertyData(system, &list, 0, nil, &bytes, &ids) == noErr else { return nil }
    return ids.compactMap { id in
        var running: UInt32 = 0
        var size: UInt32 = 4
        var input = address(kAudioProcessPropertyIsRunningInput)
        guard AudioObjectGetPropertyData(id, &input, 0, nil, &size, &running) == noErr, running != 0 else { return nil }
        var bundle: Unmanaged<CFString>?
        var key = address(kAudioProcessPropertyBundleID)
        size = UInt32(MemoryLayout.size(ofValue: bundle))
        guard AudioObjectGetPropertyData(id, &key, 0, nil, &size, &bundle) == noErr,
              let name = bundle?.takeRetainedValue() else { return nil }
        return name as String
    }
}

struct Failure: Error {
    let message: String
    init(_ message: String) { self.message = message }
}

func check(_ status: OSStatus, _ operation: String) throws {
    if status != noErr { throw Failure("\(operation) failed (\(status))") }
}

let outputQueue = DispatchQueue(label: "meeting.pcm")
final class Channel {
    let name: String
    let converter: AVAudioConverter
    let target = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: false)!

    init(_ name: String, _ format: AVAudioFormat) throws {
        self.name = name
        guard let converter = AVAudioConverter(from: format, to: target) else { throw Failure("Unsupported audio format") }
        self.converter = converter
    }

    // Audio hardware owns the callback buffers. Copy before leaving the callback.
    func enqueue(_ input: AVAudioPCMBuffer) {
        guard input.frameLength > 0, let copy = AVAudioPCMBuffer(pcmFormat: input.format, frameCapacity: input.frameLength) else { return }
        copy.frameLength = input.frameLength
        for (src, dst) in zip(UnsafeMutableAudioBufferListPointer(input.mutableAudioBufferList),
                              UnsafeMutableAudioBufferListPointer(copy.mutableAudioBufferList)) {
            if let from = src.mData, let to = dst.mData { memcpy(to, from, Int(min(src.mDataByteSize, dst.mDataByteSize))) }
        }
        outputQueue.async { self.convert(copy) }
    }

    func convert(_ input: AVAudioPCMBuffer) {
        let capacity = AVAudioFrameCount(Double(input.frameLength) * 16000 / input.format.sampleRate) + 128
        guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
        var supplied = false
        var error: NSError?
        let status = converter.convert(to: out, error: &error) { _, flag in
            if supplied { flag.pointee = .noDataNow; return nil }
            supplied = true
            flag.pointee = .haveData
            return input
        }
        if status == .error { send("error Audio conversion failed"); exit(1) }
        if out.frameLength > 0, let samples = out.int16ChannelData {
            send(name + " " + Data(bytes: samples[0], count: Int(out.frameLength) * 2).base64EncodedString())
        }
    }
}

final class SystemAudio {
    var tap: AudioObjectID = 0
    var device: AudioObjectID = 0
    var callback: AudioDeviceIOProcID?

    func start() throws {
        let description = CATapDescription(monoGlobalTapButExcludeProcesses: [])
        description.name = "MeetCortex"
        description.isPrivate = true
        description.muteBehavior = .unmuted
        try check(AudioHardwareCreateProcessTap(description, &tap), "System audio permission")
        var format = AudioStreamBasicDescription()
        var size = UInt32(MemoryLayout.size(ofValue: format))
        var key = address(kAudioTapPropertyFormat)
        try check(AudioObjectGetPropertyData(tap, &key, 0, nil, &size, &format), "System audio format")
        guard let stream = AVAudioFormat(streamDescription: &format) else { throw Failure("Unsupported system audio") }
        let channel = try Channel("system", stream)
        let spec: [String: Any] = [
            kAudioAggregateDeviceNameKey: "MeetCortex audio",
            kAudioAggregateDeviceUIDKey: UUID().uuidString,
            kAudioAggregateDeviceIsPrivateKey: true,
            kAudioAggregateDeviceTapAutoStartKey: true,
            kAudioAggregateDeviceTapListKey: [[kAudioSubTapUIDKey: description.uuid.uuidString,
                                               kAudioSubTapDriftCompensationKey: true]]
        ]
        try check(AudioHardwareCreateAggregateDevice(spec as CFDictionary, &device), "Audio device")
        try check(AudioDeviceCreateIOProcIDWithBlock(&callback, device, nil) { _, data, _, _, _ in
            if data.pointee.mBuffers.mDataByteSize > 0,
               let buffer = AVAudioPCMBuffer(pcmFormat: stream, bufferListNoCopy: data, deallocator: nil) {
                channel.enqueue(buffer)
            }
        }, "System audio capture")
        try check(AudioDeviceStart(device, callback), "System audio start")
    }

    func stop() {
        if let callback {
            AudioDeviceStop(device, callback)
            AudioDeviceDestroyIOProcID(device, callback)
        }
        if device != 0 { AudioHardwareDestroyAggregateDevice(device) }
        if tap != 0 { AudioHardwareDestroyProcessTap(tap) }
    }
}

func capture(_ mode: String) throws {
    let engine = AVAudioEngine()
    let system = SystemAudio()
    defer {
        engine.stop()
        system.stop()
        outputQueue.sync {}
    }
    if mode != "system" {
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.channelCount > 0, format.sampleRate > 0 else { throw Failure("No microphone available") }
        let channel = try Channel("mic", format)
        input.installTap(onBus: 0, bufferSize: 4096, format: format) { buffer, _ in channel.enqueue(buffer) }
        try engine.start()
    }
    if mode != "mic" { try system.start() }
    outputQueue.sync { send("ready") }
    // EOF also stops capture when the parent exits unexpectedly.
    _ = readLine()
}

do {
    switch CommandLine.arguments.last {
    case "fixture":
        // Offline integration check of the same conversion used for hardware input.
        let file = try AVAudioFile(forReading: URL(fileURLWithPath: CommandLine.arguments[1]))
        let channel = try Channel("system", file.processingFormat)
        guard let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 4096) else {
            throw Failure("Could not allocate sample buffer")
        }
        send("ready")
        while file.framePosition < file.length {
            try file.read(into: buffer)
            channel.enqueue(buffer)
        }
        outputQueue.sync {}
    case "watch":
        let parent = getppid()
        repeat {
            autoreleasepool {
                if let names = activeInputs() { send("apps " + names.joined(separator: ",")) }
                else { send("unavailable") }
            }
            Thread.sleep(forTimeInterval: 3)
        } while getppid() == parent
    case "mic", "system", "both":
        try capture(CommandLine.arguments.last!)
    default: throw Failure("Expected watch, mic, system or both")
    }
} catch {
    send("error " + ((error as? Failure)?.message ?? error.localizedDescription))
    exit(1)
}
