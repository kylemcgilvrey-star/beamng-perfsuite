#pragma once
// beamrt.log next to the game's exe. The worker thread copies it to the user folder (link.cpp).
#include "../../../native/common/user_folder.hpp"
#include <cstdarg>
#include <cstring>
#include <cstdio>
#include <deque>
#include <mutex>

namespace brt {

class Log {
public:
    static Log& get() { static Log l; return l; }
    void open(const std::wstring& path) {
        std::lock_guard<std::mutex> lock(m_);
        // The log of the session before stays as beamrt.previous.log: after a crash that is the one that matters.
        // While the game starts it tests each graphics card, and ReShade loads and unloads the add-ons every time: one log for all of them.
        wchar_t mark[32] = {};
        const std::wstring now = std::to_wstring(GetCurrentProcessId());
        const bool again = GetEnvironmentVariableW(L"BEAMRT_LOG", mark, 32) && now == mark;
        SetEnvironmentVariableW(L"BEAMRT_LOG", now.c_str());
        const size_t dot = path.rfind(L".log");
        if (!again) MoveFileExW(path.c_str(), (path.substr(0, dot) + L".previous.log").c_str(), MOVEFILE_REPLACE_EXISTING);
        file_ = CreateFileW(path.c_str(), FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, again ? OPEN_ALWAYS : CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
        path_ = path;
    }
    void close() { std::lock_guard<std::mutex> lock(m_); if (file_ != INVALID_HANDLE_VALUE) CloseHandle(file_); file_ = INVALID_HANDLE_VALUE; }
    void write(const char* level, const char* text) {
        SYSTEMTIME t;
        GetLocalTime(&t);
        char line[1200];
        std::snprintf(line, sizeof(line), "%02d:%02d:%02d.%03d %-5s %s\r\n", t.wHour, t.wMinute, t.wSecond, t.wMilliseconds, level, text);
        std::lock_guard<std::mutex> lock(m_);
        if (written_ > 4 << 20) return;   // something is repeating itself
        written_ += std::strlen(line);
        DWORD n = 0;
        // Straight to the system, so the last line survives a crash.
        if (file_ != INVALID_HANDLE_VALUE) WriteFile(file_, line, DWORD(std::strlen(line)), &n, nullptr);
        std::string s(line);
        s.resize(s.size() - 2);
        tail_.push_back(s);
        if (tail_.size() > 60) tail_.pop_front();
        ++lines_;
    }
    std::deque<std::string> tail() { std::lock_guard<std::mutex> lock(m_); return tail_; }
    unsigned lines() { std::lock_guard<std::mutex> lock(m_); return lines_; }
    std::wstring path() { std::lock_guard<std::mutex> lock(m_); return path_; }

private:
    std::mutex m_;
    HANDLE file_ = INVALID_HANDLE_VALUE;
    std::wstring path_;
    std::deque<std::string> tail_;
    size_t written_ = 0;
    unsigned lines_ = 0;
};

inline void logv(const char* level, const char* f, va_list a) { char b[1024]; std::vsnprintf(b, sizeof(b), f, a); Log::get().write(level, b); }
inline void info(const char* f, ...) { va_list a; va_start(a, f); logv("info", f, a); va_end(a); }
inline void warn(const char* f, ...) { va_list a; va_start(a, f); logv("warn", f, a); va_end(a); }
inline void fail(const char* f, ...) { va_list a; va_start(a, f); logv("ERROR", f, a); va_end(a); }

inline std::string utf8(const std::wstring& w) {
    std::string s(size_t(WideCharToMultiByte(CP_UTF8, 0, w.data(), int(w.size()), nullptr, 0, nullptr, nullptr)), 0);
    WideCharToMultiByte(CP_UTF8, 0, w.data(), int(w.size()), s.data(), int(s.size()), nullptr, nullptr);
    return s;
}
inline double seconds() {
    static const double f = [] { LARGE_INTEGER v; QueryPerformanceFrequency(&v); return double(v.QuadPart); }();
    LARGE_INTEGER t;
    QueryPerformanceCounter(&t);
    return double(t.QuadPart) / f;
}

}  // namespace brt
