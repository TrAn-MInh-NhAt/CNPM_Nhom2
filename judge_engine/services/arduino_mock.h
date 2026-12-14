#ifndef ARDUINO_MOCK_H
#define ARDUINO_MOCK_H
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <ctype.h>
#include <string>
#include <algorithm>

// Pin mode constants
#define INPUT 0
#define OUTPUT 1
#define INPUT_PULLUP 2
#define HIGH 1
#define LOW 0
#define LED_BUILTIN 13

// Minimal Arduino String wrapper compatible with std::string
class String : public std::string {
public:
    using std::string::string;
    String() : std::string() {}
    String(const std::string& s) : std::string(s) {}
    String(const char* s) : std::string(s ? s : "") {}
    String(int v) : std::string(std::to_string(v)) {}
    String(long v) : std::string(std::to_string(v)) {}
    String(float v) : std::string(std::to_string(v)) {}
    String(double v) : std::string(std::to_string(v)) {}

    void trim() {
        size_t start = find_first_not_of(" \t\r\n");
        if (start == std::string::npos) { clear(); return; }
        size_t end = find_last_not_of(" \t\r\n");
        *this = substr(start, end - start + 1);
    }
    int toInt() const { try { return std::stoi(*this); } catch (...) { return 0; } }
    float toFloat() const { try { return std::stof(*this); } catch (...) { return 0.0f; } }
    int indexOf(char c, size_t from = 0) const {
        size_t pos = find(c, from);
        return pos == std::string::npos ? -1 : (int)pos;
    }
    int indexOf(const char* s, size_t from = 0) const {
        size_t pos = find(s, from);
        return pos == std::string::npos ? -1 : (int)pos;
    }
    String substring(size_t from) const { return from >= size() ? String("") : String(substr(from)); }
    String substring(size_t from, size_t to) const {
        if (from >= size() || to <= from) return String("");
        return String(substr(from, to - from));
    }
};

// Core Arduino macros
#define pinMode(pin, mode) ((void)(pin), (void)(mode))
#define digitalWrite(pin, val) ((void)(pin), (void)(val))
#define analogWrite(pin, val) ((void)(pin), (void)(val))
#define delay(ms) ((void)(ms))
#define delayMicroseconds(us) ((void)(us))
#define constrain(x, a, b) ((x)<(a)?(a):((x)>(b)?(b):(x)))
#define map(x, in_min, in_max, out_min, out_max) (((in_max) == (in_min)) ? (out_min) : ((x - in_min) * (out_max - out_min) / (in_max - in_min) + out_min))

// Helper doc gia tri so tu stdin cho cac ham cam bien
static inline bool _mock_read_double(double* outVal) {
    int c;
    while ((c = getchar()) != EOF && isspace(c)) {}
    if (c == EOF) return false;
    ungetc(c, stdin);
    return scanf("%lf", outVal) == 1;
}

// Doc gia tri analog (0-1023) tu stdin
static inline int analogRead(int pin) {
    (void)pin;
    double v = 0;
    if (_mock_read_double(&v)) return (int)v;
    return 0;
}

// Doc trang thai digital (0/1) tu stdin
static inline int digitalRead(int pin) {
    (void)pin;
    double v = 0;
    if (_mock_read_double(&v)) return ((int)v) ? HIGH : LOW;
    return LOW;
}

// Doc do rong xung (microseconds) tu stdin - ho tro ca 2 va 3 tham so
static inline unsigned long pulseIn(int pin, int val, unsigned long timeout = 1000000UL) {
    (void)pin;
    (void)val;
    (void)timeout;
    double v = 0;
    if (_mock_read_double(&v) && v >= 0) return (unsigned long)v;
    return 0UL;
}

static inline unsigned long millis(void) { return 0UL; }
static inline unsigned long micros(void) { return 0UL; }

// Serial mock doc/ghi qua stdin/stdout
struct SerialClass {
    void begin(int baud) { (void)baud; }

    template<typename T> void print(T val) { printf("%s", std::to_string(val).c_str()); }
    template<typename T> void println(T val) { printf("%s\n", std::to_string(val).c_str()); }

    void println() { printf("\n"); }
    void print(const char* s) { printf("%s", s ? s : ""); }
    void println(const char* s) { printf("%s\n", s ? s : ""); }
    void print(const std::string& s) { printf("%s", s.c_str()); }
    void println(const std::string& s) { printf("%s\n", s.c_str()); }
    void print(const String& s) { printf("%s", s.c_str()); }
    void println(const String& s) { printf("%s\n", s.c_str()); }
    void print(bool b) { printf("%d", b ? 1 : 0); }
    void println(bool b) { printf("%d\n", b ? 1 : 0); }
    void print(float f, int d = 2) { printf("%.*f", d, (double)f); }
    void println(float f, int d = 2) { printf("%.*f\n", d, (double)f); }
    void print(double f, int d = 2) { printf("%.*f", d, f); }
    void println(double f, int d = 2) { printf("%.*f\n", d, f); }

    bool available() {
        int c = getchar();
        if (c == EOF) return false;
        ungetc(c, stdin);
        return true;
    }

    int read() { return getchar(); }

    int parseInt() {
        int v = 0;
        if (scanf("%d", &v) == 1) return v;
        return 0;
    }

    float parseFloat() {
        float v = 0.0f;
        if (scanf("%f", &v) == 1) return v;
        return 0.0f;
    }

    String readStringUntil(char terminator) {
        std::string res;
        int c;
        while ((c = getchar()) != EOF) {
            if ((char)c == terminator) break;
            if (c != '\r') res.push_back((char)c);
        }
        return String(res);
    }

    String readString() {
        std::string res;
        int c;
        while ((c = getchar()) != EOF) {
            if (c != '\r') res.push_back((char)c);
        }
        return String(res);
    }
};

inline SerialClass Serial;
#endif // ARDUINO_MOCK_H
