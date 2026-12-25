top='.'
out='build'
def options(ctx): ctx.load('pebble_sdk')
def configure(ctx): ctx.load('pebble_sdk')
def build(ctx):
    ctx.load('pebble_sdk')
    binaries=[]
    cached=ctx.env
    for p in ctx.env.TARGET_PLATFORMS:
        ctx.env=ctx.all_envs[p]
        ctx.set_group(ctx.env.PLATFORM_NAME)
        elf='{}/pebble-app.elf'.format(ctx.env.BUILD_DIR)
        ctx.pbl_build(source=ctx.path.ant_glob('src/c/**/*.c'),target=elf,bin_type='app')
        binaries.append({'platform':p,'app_elf':elf})
    ctx.env=cached
    ctx.set_group('bundle')
    ctx.pbl_bundle(binaries=binaries,js=[])
