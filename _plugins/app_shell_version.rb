require "digest"

# sw.js keeps the app shell in a cache named after the shell's contents, so
# that a deploy which changes the shell changes the bytes of sw.js (which is
# what makes browsers install the new worker) and one which doesn't leaves
# returning visitors alone. Liquid can't hash file contents, and the contents
# that matter are the rendered ones, so the name is filled in here after the
# site has been written.
#
# sw.js itself goes into the digest so that a change to the worker's logic
# never reuses a cache populated by the previous logic.
module AppShellVersion
  PLACEHOLDER = "@@APP_SHELL_VERSION@@".freeze

  def self.digest(site, worker_source)
    digest = Digest::SHA256.new
    site.data.fetch("app_shell").each do |url|
      # A listed file that wasn't built raises here and fails the build.
      contents = File.binread(File.join(site.dest, url.split("?").first))
      digest << url << "\0" << contents.bytesize.to_s << "\0" << contents
    end
    digest << worker_source
    digest.hexdigest[0, 16]
  end

  def self.stamp(site)
    worker_path = File.join(site.dest, "sw.js")
    worker_source = File.read(worker_path)
    unless worker_source.include?(PLACEHOLDER)
      raise Jekyll::Errors::FatalException,
            "#{worker_path} does not contain #{PLACEHOLDER}"
    end

    File.write(worker_path,
               worker_source.gsub(PLACEHOLDER, digest(site, worker_source)))
  end
end

Jekyll::Hooks.register :site, :post_write do |site|
  AppShellVersion.stamp(site)
end
