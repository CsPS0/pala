class Pala < Formula
  desc "Interaktív terminálos felület (TUI) a Kréta e-napló rendszerhez"
  homepage "https://github.com/CsPS0/pala"
  version "2.0.0"
  license "MIT"

  on_macos do
    url "https://github.com/CsPS0/pala/releases/download/v2.0.0/pala-macos"
    sha256 "6a9cffa66c19ac2aa9a25b2b2d71e820a3fa85cd8cc2f46cf51b2cd3a8643b25"
  end

  on_linux do
    url "https://github.com/CsPS0/pala/releases/download/v2.0.0/pala-linux"
    sha256 "7d82bb1596f309782950c386f887331fe7751f294c722b77af03dd8822732a98"
  end

  def install
    if OS.mac?
      bin.install "pala-macos" => "pala"
    elsif OS.linux?
      bin.install "pala-linux" => "pala"
    end
  end

  test do
    system "#{bin}/pala", "--help"
  end
end
